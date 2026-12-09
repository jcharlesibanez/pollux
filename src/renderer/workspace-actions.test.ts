import { describe, expect, it, vi } from "vitest";
import { createActionRegistry } from "../core/actions";
import type { FolderPickerDirectory, FolderPickerResult, PolluxBridge } from "../shared/ipc";
import type { AppState } from "./runtime";
import { createStore } from "./store";
import { registerWorkspaceActions, type FolderPickerState } from "./workspace-actions";

const directory: FolderPickerDirectory = {
  kind: "directory",
  path: "/projects",
  canGoUp: true,
  folders: ["example"],
};
const workspace = { root: "/projects/example", name: "example" };

function harness() {
  const actions = createActionRegistry();
  const state = createStore<AppState>({ workspace: null, file: null, error: null });
  const folderPicker = createStore<FolderPickerState | null>(null);
  const openFolder = vi.fn().mockResolvedValue(workspace);
  const findFile = vi.fn<PolluxBridge["workspace"]["findFile"]>().mockResolvedValue("src/alpha.ts");
  const readFile = vi.fn<PolluxBridge["workspace"]["readFile"]>().mockResolvedValue("example");
  const browseFolders = vi.fn<PolluxBridge["workspace"]["browseFolders"]>();
  const bridge = {
    workspace: {
      openFolder,
      browseFolders,
      current: vi.fn(),
      readDirectory: vi.fn(),
      readFile,
      findFile,
    },
  };
  registerWorkspaceActions({ actions, state, folderPicker, bridge });
  return { actions, state, folderPicker, browseFolders, openFolder, readFile, findFile };
}

describe("opening a workspace", () => {
  it("opens the gaze chooser and waits for an explicit folder selection", async () => {
    const h = harness();
    h.browseFolders
      .mockResolvedValueOnce(directory)
      .mockResolvedValueOnce({ kind: "opened", workspace });
    await h.actions.run("folder.open", { source: "gaze" });
    expect(h.browseFolders).toHaveBeenCalledExactlyOnceWith({ kind: "start" });
    expect(h.folderPicker.get()?.directory).toBe(directory);
    expect(h.state.get().workspace).toBeNull();
    expect(h.openFolder).not.toHaveBeenCalled();

    await h.actions.run("folder.picker.navigate", { targetId: "folder:open" });
    expect(h.browseFolders).toHaveBeenLastCalledWith({ kind: "open" });
    expect(h.state.get().workspace).toBe(workspace);
    expect(h.folderPicker.get()).toBeNull();
  });

  it("ignores a directory result after cancellation and preserves the native picker path", async () => {
    const h = harness();
    let resolveStart = (_result: FolderPickerResult): void => {};
    const pending = new Promise<FolderPickerResult>((resolve) => {
      resolveStart = resolve;
    });
    h.browseFolders.mockReturnValueOnce(pending).mockResolvedValueOnce({ kind: "cancelled" });
    const starting = h.actions.run("folder.open", { source: "gaze" });
    await h.actions.run("folder.picker.navigate", { targetId: "folder:cancel" });
    resolveStart(directory);
    await starting;
    expect(h.folderPicker.get()).toBeNull();
    expect(h.state.get().workspace).toBeNull();

    await h.actions.run("folder.open");
    expect(h.openFolder).toHaveBeenCalledOnce();
    expect(h.state.get().workspace).toBe(workspace);
  });

  it("opens a named workspace and resolves a spoken filename through the regular file action", async () => {
    const h = harness();
    await h.actions.run("folder.open", { source: "voice", name: "Example" });
    await h.actions.run("file.open", { source: "voice", name: "Alpha" });
    expect(h.openFolder).toHaveBeenCalledExactlyOnceWith("Example");
    expect(h.findFile).toHaveBeenCalledExactlyOnceWith("Alpha");
    expect(h.readFile).toHaveBeenCalledExactlyOnceWith("src/alpha.ts");
    expect(h.state.get()).toMatchObject({
      workspace,
      file: { path: "src/alpha.ts", text: "example" },
    });
  });
});
