import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import defaults from "../../defaults/config.json";
import { IpcChannel } from "../shared/ipc";
import { feedbackArchive } from "./feedback-archive";

interface Capture {
  id: string;
  expiresAt: number;
  capturing: boolean;
}

function windowIsActive(window: BrowserWindow | null): boolean {
  return Boolean(
    window &&
    !window.isDestroyed() &&
    window.isVisible() &&
    !window.isMinimized() &&
    window.isFocused(),
  );
}

export function registerFeedbackIpc(isTrusted: (event: IpcMainInvokeEvent) => boolean): void {
  const sessions = new WeakMap<WebContents, Capture>();
  const watched = new WeakSet<WebContents>();

  function requireTrusted(event: IpcMainInvokeEvent): void {
    if (!isTrusted(event)) throw new Error("Unauthorized feedback recording request.");
  }

  ipcMain.handle(IpcChannel.beginFeedback, (event) => {
    requireTrusted(event);
    const { sender } = event;
    if (!windowIsActive(BrowserWindow.fromWebContents(sender))) {
      throw new Error("Bring Pollux to the front to start feedback recording.");
    }
    if (!watched.has(sender)) {
      watched.add(sender);
      sender.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
        if (isMainFrame && !isSameDocument) sessions.delete(sender);
      });
      sender.on("render-process-gone", () => sessions.delete(sender));
    }
    const id = randomUUID();
    sessions.set(sender, {
      id,
      expiresAt: performance.now() + defaults["feedback.max_recording_ms"],
      capturing: false,
    });
    return id;
  });

  ipcMain.handle(IpcChannel.captureFeedbackFrame, async (event, id: unknown) => {
    requireTrusted(event);
    const { sender } = event;
    const capture = sessions.get(sender);
    if (!capture || id !== capture.id || performance.now() >= capture.expiresAt) return null;
    const window = BrowserWindow.fromWebContents(sender);
    if (capture.capturing || !windowIsActive(window)) return null;
    capture.capturing = true;
    try {
      // Capture this WebContents only. The desktop, other windows and the camera are separate.
      const image = await sender.capturePage(undefined, { stayHidden: true });
      if (sessions.get(sender) !== capture || !windowIsActive(window) || image.isEmpty())
        return null;
      const { width, height } = image.getSize();
      const scale = Math.min(1, defaults["feedback.screen_max_size_px"] / Math.max(width, height));
      const resized =
        scale < 1
          ? image.resize({ width: Math.max(1, Math.round(width * scale)), quality: "good" })
          : image;
      return Uint8Array.from(resized.toJPEG(defaults["feedback.screen_jpeg_quality"])).buffer;
    } finally {
      capture.capturing = false;
    }
  });

  ipcMain.handle(IpcChannel.endFeedback, (event, id: unknown) => {
    requireTrusted(event);
    if (sessions.get(event.sender)?.id === id) sessions.delete(event.sender);
  });

  ipcMain.handle(IpcChannel.saveFeedback, async (event, report: unknown, video: unknown) => {
    requireTrusted(event);
    if (
      typeof report !== "string" ||
      report.length === 0 ||
      Buffer.byteLength(report) > defaults["feedback.max_report_bytes"] ||
      !(video instanceof ArrayBuffer) ||
      video.byteLength > defaults["feedback.max_video_bytes"]
    ) {
      throw new Error("The feedback bundle is too large or could not be read.");
    }

    // The in-app Save action uses a fixed destination so gaze users can save without a
    // system dialog. A private staging directory keeps interrupted writes out of Downloads.
    const directory = path.join(app.getPath("downloads"), "Pollux Feedback");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = await mkdtemp(path.join(directory, ".recording-"));
    const stamp = new Date().toISOString().replaceAll(":", "-");
    const name = `pollux-feedback-${stamp}-${randomUUID().slice(0, 8)}.zip`;
    const file = path.join(directory, name);
    try {
      const staging = path.join(temporary, name);
      await writeFile(staging, feedbackArchive(report, video), { flag: "wx", mode: 0o600 });
      await rename(staging, file);
      return file;
    } finally {
      await rm(temporary, { force: true, recursive: true });
    }
  });
}
