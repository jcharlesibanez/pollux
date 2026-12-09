import { ipcMain, type IpcMainInvokeEvent, type Session, type WebContents } from "electron";
import { IpcChannel } from "../shared/ipc";

/** Chromium checks media permission before asking for it. Both paths enforce the same opt-in. */
export function registerMediaPermissions(
  session: Session,
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean,
  isRendererUrl: (url: string | undefined) => boolean,
): void {
  const video = new WeakSet<WebContents>();
  const audio = new WeakSet<WebContents>();
  const watched = new WeakSet<WebContents>();

  function registerOptIn(channel: string, enabled: WeakSet<WebContents>): void {
    ipcMain.handle(channel, (event, enable: unknown) => {
      if (!isTrustedSender(event) || typeof enable !== "boolean") {
        throw new Error("Invalid media permission request.");
      }
      const contents = event.sender;
      if (!enable) {
        enabled.delete(contents);
        return;
      }
      if (!watched.has(contents)) {
        watched.add(contents);
        const reset = (): void => {
          audio.delete(contents);
          video.delete(contents);
        };
        // Reloads can keep the same WebContents but must get a new opt-in.
        contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
          if (isMainFrame && !isSameDocument) reset();
        });
        contents.on("render-process-gone", reset);
      }
      enabled.add(contents);
    });
  }

  registerOptIn(IpcChannel.setCameraEnabled, video);
  registerOptIn(IpcChannel.setMicrophoneEnabled, audio);

  function canUseMedia(
    contents: WebContents | null,
    url: string | undefined,
    main: boolean,
    type: unknown,
  ): boolean {
    const enabled = type === "video" ? video : type === "audio" ? audio : null;
    return contents !== null && main && enabled?.has(contents) === true && isRendererUrl(url);
  }

  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    const types = "mediaTypes" in details ? details.mediaTypes : undefined;
    callback(
      permission === "clipboard-sanitized-write" ||
        (permission === "media" &&
          types?.length === 1 &&
          canUseMedia(contents, details.requestingUrl, details.isMainFrame, types[0])),
    );
  });

  session.setPermissionCheckHandler(
    (contents, permission, _origin, details) =>
      permission === "clipboard-sanitized-write" ||
      (permission === "media" &&
        canUseMedia(contents, details.requestingUrl, details.isMainFrame, details.mediaType)),
  );
}
