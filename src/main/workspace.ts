import {
  BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
  type WebContents,
} from "electron";
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import {
  IpcChannel,
  type DirectoryEntry,
  type EntryKind,
  type FolderPickerDirectory,
  type FolderPickerResult,
  type WorkspaceInfo,
} from "../shared/ipc";
import { findNamedFile, findNamedFolder, voicePathArgument } from "./voice-paths";
import { joinWorkspacePath, resolveInWorkspace } from "./workspace-paths";

export interface WorkspaceIpcOptions {
  /** Folder given on the command line, if any. */
  initialFolder: string | null;
  /** Only the app's own renderer may use the workspace channels. */
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean;
}

/** The main process owns the single open folder; the renderer can only reach files inside it. */
export async function registerWorkspaceIpc({
  initialFolder,
  isTrustedSender,
}: WorkspaceIpcOptions): Promise<void> {
  let root: string | null = initialFolder ? await openableFolder(initialFolder) : null;
  const pickers = new WeakMap<
    WebContents,
    { frame: IpcMainInvokeEvent["senderFrame"]; directory?: FolderPickerDirectory; busy: boolean }
  >();

  const info = (): WorkspaceInfo | null =>
    root === null ? null : { root, name: path.basename(root) || root };

  function requireRoot(): string {
    if (root === null) throw new Error("No folder is open.");
    return root;
  }

  function handle(channel: string, listener: (...args: unknown[]) => Promise<unknown>): void {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!isTrustedSender(event)) throw new Error(`Refused ${channel} from an untrusted frame.`);
      return listener(...args);
    });
  }

  ipcMain.handle(IpcChannel.openFolder, async (event, name?: unknown) => {
    if (!isTrustedSender(event)) throw new Error("Refused folder open from an untrusted frame.");
    let picked: string;
    if (name !== undefined) {
      const directory = pickers.get(event.sender)?.directory?.path;
      const nearby = [directory, root, root && path.dirname(root), process.cwd()].filter(
        (folder) => folder !== null && folder !== undefined,
      );
      picked = await findNamedFolder(voicePathArgument(name), nearby);
    } else {
      const window = BrowserWindow.fromWebContents(event.sender);
      const options: OpenDialogOptions = {
        title: "Open folder",
        properties: ["openDirectory", "createDirectory"],
      };
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths[0] === undefined) return null;
      picked = await realpath(result.filePaths[0]);
    }
    if (!isTrustedSender(event)) return null;
    pickers.delete(event.sender);
    root = picked;
    return info();
  });

  ipcMain.handle(
    IpcChannel.browseFolders,
    async (event, command: unknown): Promise<FolderPickerResult> => {
      if (!isTrustedSender(event))
        throw new Error("Refused folder picker from an untrusted frame.");
      if (!command || typeof command !== "object" || !("kind" in command)) {
        throw new TypeError("Invalid folder picker command.");
      }
      const { sender, senderFrame } = event;
      let picker = pickers.get(sender);
      let destination: string;

      if (command.kind === "cancel") {
        pickers.delete(sender);
        return { kind: "cancelled" };
      }
      if (command.kind === "start") {
        picker = { frame: senderFrame, busy: false };
        pickers.set(sender, picker);
        destination = root ?? homedir();
      } else {
        if (!picker?.directory || picker.frame !== senderFrame || picker.busy) {
          throw new Error("The folder picker is not ready.");
        }
        const current = picker.directory;
        if (command.kind === "open") {
          picker.busy = true;
          try {
            const directory = await openableFolder(current.path);
            if (!directory) throw new Error("The selected folder is no longer available.");
            if (pickers.get(sender) !== picker || !isTrustedSender(event))
              return { kind: "cancelled" };
            pickers.delete(sender);
            root = directory;
            return { kind: "opened", workspace: { root, name: path.basename(root) || root } };
          } finally {
            picker.busy = false;
          }
        }
        if (command.kind === "parent") destination = path.dirname(current.path);
        else if (
          command.kind === "enter" &&
          "index" in command &&
          typeof command.index === "number" &&
          Number.isSafeInteger(command.index)
        ) {
          // The renderer can choose a displayed folder rather than supplying an arbitrary path.
          const child = current.folders[command.index];
          if (!child) throw new Error("The selected folder is no longer listed.");
          destination = path.join(current.path, child);
        } else throw new TypeError("Invalid folder picker command.");
      }

      picker.busy = true;
      try {
        const directory = await readPickerDirectory(destination);
        if (pickers.get(sender) !== picker || !isTrustedSender(event)) return { kind: "cancelled" };
        picker.directory = directory;
        return directory;
      } finally {
        picker.busy = false;
      }
    },
  );

  handle(IpcChannel.currentWorkspace, () => Promise.resolve(info()));

  handle(IpcChannel.readDirectory, async (relativePath) => {
    const parent = expectPath(relativePath);
    const directory = resolveInWorkspace(requireRoot(), parent);
    const dirents = await readdir(directory, { withFileTypes: true });
    const entries = await Promise.all(
      dirents.map(async (dirent): Promise<DirectoryEntry | null> => {
        const kind = await entryKind(dirent, path.join(directory, dirent.name));
        return kind
          ? { name: dirent.name, path: joinWorkspacePath(parent, dirent.name), kind }
          : null;
      }),
    );
    return entries.filter((entry) => entry !== null);
  });

  handle(IpcChannel.readFile, async (relativePath) => {
    const file = resolveInWorkspace(requireRoot(), expectPath(relativePath));
    return readFile(file, "utf8");
  });

  handle(IpcChannel.findFile, async (name) => {
    const workspace = requireRoot();
    const file = await findNamedFile(workspace, voicePathArgument(name));
    if (workspace !== root) throw new Error("The folder changed while finding the file.");
    return file;
  });
}

function expectPath(value: unknown): string {
  if (typeof value !== "string") throw new TypeError("Expected a workspace-relative path string.");
  return value;
}

async function readPickerDirectory(folder: string): Promise<FolderPickerDirectory> {
  const directory = await realpath(folder);
  const entries = await readdir(directory, { withFileTypes: true });
  const names = await Promise.all(
    entries.map(async (entry) => {
      const kind = await entryKind(entry, path.join(directory, entry.name));
      return kind === "directory" ? entry.name : null;
    }),
  );
  return {
    kind: "directory",
    path: directory,
    canGoUp: path.dirname(directory) !== directory,
    folders: names.filter((name) => name !== null).sort((a, b) => a.localeCompare(b)),
  };
}

async function openableFolder(folder: string): Promise<string | null> {
  try {
    const resolved = await realpath(folder);
    return (await stat(resolved)).isDirectory() ? resolved : null;
  } catch {
    return null;
  }
}

/** Follows symlinks so a linked folder shows up as a folder; skips sockets, FIFOs and broken links. */
async function entryKind(
  dirent: { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean },
  absolutePath: string,
): Promise<EntryKind | null> {
  if (dirent.isDirectory()) return "directory";
  if (dirent.isFile()) return "file";
  if (!dirent.isSymbolicLink()) return null;
  try {
    const target = await stat(absolutePath);
    if (target.isDirectory()) return "directory";
    return target.isFile() ? "file" : null;
  } catch {
    return null;
  }
}
