/**
 * The whole IPC surface between the renderer and the main process. Keep it small and typed:
 * every channel does one specific thing, and there is no generic "run anything" channel.
 */
export const IpcChannel = {
  openFolder: "workspace:open-folder",
  currentWorkspace: "workspace:current",
  readDirectory: "workspace:read-directory",
  readFile: "workspace:read-file",
} as const;

export interface WorkspaceInfo {
  /** Absolute path of the opened folder. */
  root: string;
  name: string;
}

export type EntryKind = "file" | "directory";

export interface DirectoryEntry {
  name: string;
  /** Relative to the workspace root, `/`-separated; `""` is the root itself. */
  path: string;
  kind: EntryKind;
}

/** Exposed to the renderer as `window.polluxBridge` by the preload script. */
export interface PolluxBridge {
  workspace: {
    /** Shows the folder picker. Resolves to `null` when the user cancels. */
    openFolder(): Promise<WorkspaceInfo | null>;
    current(): Promise<WorkspaceInfo | null>;
    readDirectory(path: string): Promise<DirectoryEntry[]>;
    readFile(path: string): Promise<string>;
  };
}
