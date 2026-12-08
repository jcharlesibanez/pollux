import { contextBridge, ipcRenderer } from "electron";
import {
  IpcChannel,
  type DirectoryEntry,
  type PolluxBridge,
  type WorkspaceInfo,
} from "../shared/ipc";

// Each method maps to exactly one channel; the renderer gets no direct access to ipcRenderer.
const bridge: PolluxBridge = {
  workspace: {
    openFolder: () => ipcRenderer.invoke(IpcChannel.openFolder) as Promise<WorkspaceInfo | null>,
    current: () => ipcRenderer.invoke(IpcChannel.currentWorkspace) as Promise<WorkspaceInfo | null>,
    readDirectory: (path) =>
      ipcRenderer.invoke(IpcChannel.readDirectory, path) as Promise<DirectoryEntry[]>,
    readFile: (path) => ipcRenderer.invoke(IpcChannel.readFile, path) as Promise<string>,
  },
};

contextBridge.exposeInMainWorld("polluxBridge", bridge);
