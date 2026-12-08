import {
  BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
} from "electron";
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { IpcChannel, type DirectoryEntry, type EntryKind, type WorkspaceInfo } from "../shared/ipc";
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

  handle(IpcChannel.openFolder, async () => {
    const window = BrowserWindow.getFocusedWindow();
    const options: OpenDialogOptions = {
      title: "Open folder",
      properties: ["openDirectory", "createDirectory"],
    };
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    const picked = result.filePaths[0];
    if (result.canceled || picked === undefined) return null;
    root = await realpath(picked);
    return info();
  });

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
}

function expectPath(value: unknown): string {
  if (typeof value !== "string") throw new TypeError("Expected a workspace-relative path string.");
  return value;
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
