import { BrowserWindow, app, protocol, session, type IpcMainInvokeEvent } from "electron";
import path from "node:path";
import { RendererHost, RendererScheme, RendererUrl, rendererCsp } from "../shared/renderer-policy";
import { registerFeedbackIpc } from "./feedback";
import { registerMediaPermissions } from "./media-permissions";
import { registerUserSettingsIpc } from "./user-settings";
import { registerVoiceIpc } from "./voice";
import { registerWorkspaceIpc } from "./workspace";
import { folderFromArgs } from "./workspace-paths";

// Set by electron-vite while `pnpm dev` runs; production loads the built files from disk.
const devServerUrl = app.isPackaged ? undefined : process.env["ELECTRON_RENDERER_URL"];
const rendererRoot = path.join(__dirname, "../renderer");
const appUrl = new URL(devServerUrl ?? RendererUrl);
const appPaths = new Set([appUrl.pathname, new URL("index.html", appUrl).pathname]);

// A secure local origin gives the module worker and its WASM assets the same origin.
protocol.registerSchemesAsPrivileged([
  { scheme: RendererScheme, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function isRendererUrl(value: string | undefined): boolean {
  if (!value) return false;
  const url = URL.parse(value);
  return (
    url !== null &&
    url.protocol === appUrl.protocol &&
    url.host === appUrl.host &&
    appPaths.has(url.pathname)
  );
}

function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const { sender, senderFrame } = event;
  return senderFrame !== null && senderFrame === sender.mainFrame && isRendererUrl(senderFrame.url);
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
      // A confirmed face gesture can start microphone capture without a DOM click.
      autoplayPolicy: "no-user-gesture-required",
    },
  });

  window.once("ready-to-show", () => window.show());

  // Never load remote content into an app window: no pop-ups and no navigating away,
  // including by dropping a file or link onto the window.
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());

  void window.loadURL(appUrl.href);
}

async function start(): Promise<void> {
  await app.whenReady();

  protocol.registerSource(RendererScheme, {
    routes: [
      {
        match: { host: RendererHost },
        source: {
          type: "directory",
          root: rendererRoot,
          headers: { "Content-Security-Policy": rendererCsp() },
        },
      },
    ],
  });
  registerMediaPermissions(session.defaultSession, isTrustedSender, isRendererUrl);
  registerFeedbackIpc(isTrustedSender);
  registerVoiceIpc(isTrustedSender);
  registerUserSettingsIpc(isTrustedSender, isRendererUrl);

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
