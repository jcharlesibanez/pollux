import { contextBridge, ipcRenderer } from "electron";
import {
  IpcChannel,
  type CloudEditStatus,
  type DirectoryEntry,
  type FolderPickerResult,
  type PolluxBridge,
  type UserLuaConfig,
  type WorkspaceInfo,
} from "../shared/ipc";

// Each method maps to exactly one channel; the renderer gets no direct access to ipcRenderer.
const bridge: PolluxBridge = {
  settings: {
    readLua: () => ipcRenderer.invoke(IpcChannel.readUserLua) as Promise<UserLuaConfig | null>,
    readTheme: () => ipcRenderer.invoke(IpcChannel.readUserTheme) as Promise<string | null>,
    onThemeChanged(listener) {
      const changed = () => listener();
      ipcRenderer.on(IpcChannel.userThemeChanged, changed);
      return () => ipcRenderer.removeListener(IpcChannel.userThemeChanged, changed);
    },
  },
  camera: {
    setEnabled: (enabled) =>
      ipcRenderer.invoke(IpcChannel.setCameraEnabled, enabled) as Promise<void>,
  },
  feedback: {
    begin: () => ipcRenderer.invoke(IpcChannel.beginFeedback) as Promise<string>,
    captureFrame: (id) =>
      ipcRenderer.invoke(IpcChannel.captureFeedbackFrame, id) as Promise<ArrayBuffer | null>,
    end: (id) => ipcRenderer.invoke(IpcChannel.endFeedback, id) as Promise<void>,
    save: (report, video) =>
      ipcRenderer.invoke(IpcChannel.saveFeedback, report, video) as Promise<string>,
  },
  voice: {
    setMicrophoneEnabled: (enabled) =>
      ipcRenderer.invoke(IpcChannel.setMicrophoneEnabled, enabled) as Promise<void>,
    setCommandListening: (enabled) =>
      ipcRenderer.invoke(IpcChannel.setCommandListening, enabled) as Promise<void>,
    transcribe: (id, wav, command) =>
      ipcRenderer.invoke(IpcChannel.transcribe, id, wav, command) as Promise<string>,
    proposeEdit: (id, request) =>
      ipcRenderer.invoke(IpcChannel.proposeEdit, id, request) as Promise<string>,
    proposeCloudEdit: (id, request) =>
      ipcRenderer.invoke(IpcChannel.proposeCloudEdit, id, request) as Promise<string>,
    cloudEditStatus: () =>
      ipcRenderer.invoke(IpcChannel.cloudEditStatus) as Promise<CloudEditStatus>,
    setCloudEditsEnabled: (enabled) =>
      ipcRenderer.invoke(IpcChannel.setCloudEditsEnabled, enabled) as Promise<CloudEditStatus>,
    cancel: (id) => ipcRenderer.invoke(IpcChannel.cancelVoiceJob, id) as Promise<void>,
  },
  workspace: {
    openFolder: (name) =>
      ipcRenderer.invoke(IpcChannel.openFolder, name) as Promise<WorkspaceInfo | null>,
    browseFolders: (command) =>
      ipcRenderer.invoke(IpcChannel.browseFolders, command) as Promise<FolderPickerResult>,
    current: () => ipcRenderer.invoke(IpcChannel.currentWorkspace) as Promise<WorkspaceInfo | null>,
    readDirectory: (path) =>
      ipcRenderer.invoke(IpcChannel.readDirectory, path) as Promise<DirectoryEntry[]>,
    readFile: (path) => ipcRenderer.invoke(IpcChannel.readFile, path) as Promise<string>,
    findFile: (name) => ipcRenderer.invoke(IpcChannel.findFile, name) as Promise<string>,
  },
};

contextBridge.exposeInMainWorld("polluxBridge", bridge);
