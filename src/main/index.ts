import { BrowserWindow, app, session, type IpcMainInvokeEvent } from "electron";
import path from "node:path";
import { registerWorkspaceIpc } from "./workspace";
import { folderFromArgs } from "./workspace-paths";

// Set by electron-vite while `pnpm dev` runs; production loads the built files from disk.
const devServerUrl = app.isPackaged ? undefined : process.env["ELECTRON_RENDERER_URL"];
const rendererIndex = path.join(__dirname, "../renderer/index.html");

// Camera and microphone will be allowed only while gaze or voice is switched on. Until those
// features exist, the only permission the app needs is writing to the clipboard (copy).
const allowedPermissions = new Set(["clipboard-sanitized-write"]);

function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url;
  if (!url) return false;
  return devServerUrl ? url.startsWith(devServerUrl) : url.startsWith("file://");
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    title: "Pollux",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.once("ready-to-show", () => window.show());

  // Never load remote content into an app window: no pop-ups and no navigating away,
  // including by dropping a file or link onto the window.
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());

  void (devServerUrl ? window.loadURL(devServerUrl) : window.loadFile(rendererIndex));
}

async function start(): Promise<void> {
  await app.whenReady();

  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(allowedPermissions.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission) =>
    allowedPermissions.has(permission),
  );

  // Packaged: argv is [executable, ...args]. Dev: [electron, appPath, ...args].
  const args = process.argv.slice(app.isPackaged ? 1 : 2);
  await registerWorkspaceIpc({
    initialFolder: folderFromArgs(args, process.cwd()),
    isTrustedSender,
  });

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

start().catch((error: unknown) => {
  console.error("Pollux failed to start:", error);
  app.exit(1);
});
