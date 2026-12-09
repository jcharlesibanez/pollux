import type { EditRequest } from "../core/voice-provider";

/**
 * The whole IPC surface between the renderer and the main process. Keep it small and typed:
 * every channel does one specific thing, and there is no generic "run anything" channel.
 */
export const IpcChannel = {
  openFolder: "workspace:open-folder",
  browseFolders: "workspace:browse-folders",
  currentWorkspace: "workspace:current",
  readDirectory: "workspace:read-directory",
  readFile: "workspace:read-file",
  findFile: "workspace:find-file",
  setCameraEnabled: "camera:set-enabled",
  beginFeedback: "feedback:begin",
  captureFeedbackFrame: "feedback:capture-frame",
  endFeedback: "feedback:end",
  saveFeedback: "feedback:save",
  setMicrophoneEnabled: "microphone:set-enabled",
  setCommandListening: "voice:set-command-listening",
  transcribe: "voice:transcribe",
  proposeEdit: "voice:propose-edit",
  proposeCloudEdit: "voice:propose-cloud-edit",
  cloudEditStatus: "voice:cloud-edit-status",
  setCloudEditsEnabled: "voice:set-cloud-edits-enabled",
  cancelVoiceJob: "voice:cancel-job",
  readUserLua: "settings:read-user-lua",
  readUserTheme: "settings:read-user-theme",
  userThemeChanged: "settings:user-theme-changed",
} as const;

export interface UserLuaConfig {
  init: string;
  modules: { path: string; source: string }[];
}

export interface CloudEditStatus {
  configured: boolean;
  enabled: boolean;
}

export interface WorkspaceInfo {
  /** Absolute path of the opened folder. */
  root: string;
  name: string;
}

export type FolderPickerCommand =
  { kind: "start" | "parent" | "open" | "cancel" } | { kind: "enter"; index: number };

export interface FolderPickerDirectory {
  kind: "directory";
  path: string;
  canGoUp: boolean;
  folders: string[];
}

export type FolderPickerResult =
  FolderPickerDirectory | { kind: "opened"; workspace: WorkspaceInfo } | { kind: "cancelled" };

export type EntryKind = "file" | "directory";

export interface DirectoryEntry {
  name: string;
  /** Relative to the workspace root, `/`-separated; `""` is the root itself. */
  path: string;
  kind: EntryKind;
}

/** Exposed to the renderer as `window.polluxBridge` by the preload script. */
export interface PolluxBridge {
  settings: {
    readLua(): Promise<UserLuaConfig | null>;
    readTheme(): Promise<string | null>;
    onThemeChanged(listener: () => void): () => void;
  };
  camera: {
    /** Arms or disarms video capture for this renderer's gaze session. */
    setEnabled(enabled: boolean): Promise<void>;
  };
  feedback: {
    begin(): Promise<string>;
    captureFrame(id: string): Promise<ArrayBuffer | null>;
    end(id: string): Promise<void>;
    save(report: string, video: ArrayBuffer): Promise<string>;
  };
  voice: {
    setMicrophoneEnabled(enabled: boolean): Promise<void>;
    setCommandListening(enabled: boolean): Promise<void>;
    transcribe(id: string, wav: ArrayBuffer, command?: true): Promise<string>;
    proposeEdit(id: string, request: EditRequest): Promise<string>;
    proposeCloudEdit(id: string, request: EditRequest): Promise<string>;
    cloudEditStatus(): Promise<CloudEditStatus>;
    setCloudEditsEnabled(enabled: boolean): Promise<CloudEditStatus>;
    cancel(id: string): Promise<void>;
  };
  workspace: {
    /** Opens a named folder or shows the system picker if a name was omitted. */
    openFolder(name?: string): Promise<WorkspaceInfo | null>;
    browseFolders(command: FolderPickerCommand): Promise<FolderPickerResult>;
    current(): Promise<WorkspaceInfo | null>;
    readDirectory(path: string): Promise<DirectoryEntry[]>;
    readFile(path: string): Promise<string>;
    findFile(name: string): Promise<string>;
  };
}
