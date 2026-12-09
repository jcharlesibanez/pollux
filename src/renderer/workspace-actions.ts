import type { Dispose } from "../core/dispose";
import { bestSpokenNames } from "../core/spoken-path";
import type { FolderPickerCommand, FolderPickerDirectory, WorkspaceInfo } from "../shared/ipc";
import { describeError } from "./errors";
import type { Runtime } from "./runtime";

export interface FolderPickerState {
  directory: FolderPickerDirectory | null;
  pending: FolderPickerCommand["kind"] | null;
  error: string | null;
}

const folderCommands = {
  "folder:parent": { kind: "parent" },
  "folder:open": { kind: "open" },
  "folder:cancel": { kind: "cancel" },
} as const satisfies Record<string, FolderPickerCommand>;

export function registerWorkspaceActions({
  actions,
  bridge,
  state,
  folderPicker,
}: Pick<Runtime, "actions" | "state" | "folderPicker"> & {
  bridge: Pick<Runtime["bridge"], "workspace">;
}): Dispose[] {
  // When files are opened in quick succession, only the most recent request may win.
  let latestRequest = 0;
  let openingFolder = false;

  function openWorkspace(workspace: WorkspaceInfo): void {
    if (workspace.root === state.get().workspace?.root) {
      state.update((current) => ({ ...current, error: null }));
      return;
    }
    latestRequest++; // A file still loading from the previous folder must not appear.
    state.update(() => ({ workspace, file: null, error: null }));
  }

  async function browse(command: FolderPickerCommand): Promise<void> {
    const current = folderPicker.get();
    if (command.kind === "start" ? current !== null : current === null) return;
    if (current?.pending && (command.kind !== "cancel" || current.pending === "open")) return;
    const pending = { directory: current?.directory ?? null, pending: command.kind, error: null };
    folderPicker.update(() => pending);
    try {
      const result = await bridge.workspace.browseFolders(command);
      if (folderPicker.get() !== pending) return;
      if (result.kind === "directory") {
        folderPicker.update(() => ({ directory: result, pending: null, error: null }));
      } else {
        if (result.kind === "opened") openWorkspace(result.workspace);
        folderPicker.update(() => null);
      }
    } catch (error) {
      if (folderPicker.get() === pending) {
        folderPicker.update(() => ({ ...pending, pending: null, error: describeError(error) }));
      }
    }
  }

  return [
    actions.register("folder.open", async ({ args: { source, name } }) => {
      const picker = folderPicker.get();
      if (openingFolder || picker?.pending) {
        if (source === "voice") throw new Error("Wait for the current folder request to finish.");
        return;
      }
      if (name === undefined && (source === "gaze" || source === "voice")) {
        if (!picker) await browse({ kind: "start" });
        const error = folderPicker.get()?.error;
        if (source === "voice" && error) throw new Error(error);
        return;
      }
      if (name !== undefined && (typeof name !== "string" || !name.trim())) {
        throw new TypeError("folder.open needs a folder name or path.");
      }
      if (picker && name === undefined) return;
      openingFolder = true;
      try {
        const workspace =
          name === undefined
            ? await bridge.workspace.openFolder()
            : await bridge.workspace.openFolder(name);
        if (workspace) {
          openWorkspace(workspace);
          folderPicker.update(() => null);
        }
      } finally {
        openingFolder = false;
      }
    }),

    actions.register("folder.picker.navigate", async ({ args: { targetId, source, name } }) => {
      const picker = folderPicker.get();
      if (openingFolder) return;
      if (source === "voice" && picker?.pending && targetId !== "folder:cancel") {
        throw new Error("Wait for the folder picker to finish loading.");
      }
      if (source === "voice" && !picker?.directory && targetId !== "folder:cancel") {
        throw new Error("Say “open folder” to show the folder picker.");
      }
      if (typeof name === "string" && picker?.directory) {
        const names = picker.directory.folders;
        const matches = bestSpokenNames(name, names, (name) => name);
        const [match] = matches;
        if (!match || matches.length !== 1)
          throw new Error(
            match ? "More than one subfolder matches." : "Subfolder not found in this picker.",
          );
        targetId = `folder:child:${names.indexOf(match)}`;
      }
      if (typeof targetId !== "string") return;
      if (Object.hasOwn(folderCommands, targetId)) {
        await browse(folderCommands[targetId as keyof typeof folderCommands]);
      } else {
        const index = /^folder:child:(\d+)$/.exec(targetId)?.[1];
        if (index !== undefined) await browse({ kind: "enter", index: Number(index) });
      }
      const error = folderPicker.get()?.error;
      if (source === "voice" && error) throw new Error(error);
    }),

    actions.register("file.open", async ({ args }) => {
      const { name, source } = args;
      if (source === "voice" && (folderPicker.get() || openingFolder)) {
        throw new Error("Choose a folder before opening a file.");
      }
      const { path } = args;
      if (typeof name !== "string" && (typeof path !== "string" || path === "")) {
        throw new TypeError('file.open needs a "path" argument relative to the open folder.');
      }
      const request = ++latestRequest;
      const resolved = typeof name === "string" ? await bridge.workspace.findFile(name) : path;
      if (typeof resolved !== "string") return;
      if (request !== latestRequest) return;
      const text = await bridge.workspace.readFile(resolved);
      if (request !== latestRequest) return;
      state.update((current) => ({ ...current, file: { path: resolved, text }, error: null }));
    }),
  ];
}
