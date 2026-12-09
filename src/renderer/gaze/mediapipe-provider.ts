import type { ConfigStore } from "../../core/config";
import type { GazeProvider } from "../../core/gaze-provider";
import type { PolluxBridge } from "../../shared/ipc";
import type { PolluxConfig } from "../runtime";
import type { FaceWorkerFrame, FaceWorkerMessage } from "./face-landmarker.worker";
import FaceWorker from "./face-landmarker.worker?worker";

function cameraError(error: unknown): unknown {
  if (!(error instanceof DOMException)) return error;
  switch (error.name) {
    case "NotAllowedError":
      return new Error("Camera access was denied. Allow Pollux to use the camera and try again.");
    case "NotFoundError":
      return new Error("No camera was found.");
    case "NotReadableError":
      return new Error("The camera could not be opened. It may be in use by another app.");
    default:
      return error;
  }
}

export function createMediaPipeProvider(
  camera: PolluxBridge["camera"],
  config: ConfigStore<PolluxConfig>,
): GazeProvider {
  return {
    start(sink) {
      const width = config.get("gaze.camera.width");
      const height = config.get("gaze.camera.height");
      const frameRate = config.get("gaze.camera.frame_rate");
      const startupMs = config.get("gaze.camera.worker_startup_ms");
      const resumeMs = config.get("gaze.camera.resume_timeout_ms");
      if (width <= 0 || height <= 0 || frameRate <= 0 || startupMs <= 0 || resumeMs <= 0) {
        throw new Error("Camera dimensions, frame rate and timeouts must be positive.");
      }
      const interval = 1000 / frameRate;

      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      const worker = new FaceWorker();
      const controller = new AbortController();
      const { signal } = controller;
      let stream: MediaStream | null = null;
      let track: MediaStreamTrack | undefined;
      let timer: number | undefined;
      let foreground = false;
      let generation = 0;
      let inFlight: number | undefined;
      let sampledAt = 0;
      let lastVideoTime = -1;
      let lastVideoFrameAt = 0;
      let requestedPermission = false;
      let capturing = false;
      let workerIsReady: () => void = () => undefined;
      const workerStarted = new Promise<void>((resolve) => {
        workerIsReady = resolve;
      });
      const stopped = new Promise<never>((_, reject) => {
        signal.addEventListener(
          "abort",
          () => {
            const reason: unknown = signal.reason;
            reject(reason instanceof Error ? reason : new Error(String(reason)));
          },
          { once: true },
        );
      });
      const startupTimeout = window.setTimeout(() => {
        fail(new Error("The gaze worker took too long to start."));
      }, startupMs);

      function stop(
        reason: unknown = new DOMException("Gaze capture stopped.", "AbortError"),
      ): void {
        if (signal.aborted) return;
        controller.abort(reason);
        window.clearTimeout(startupTimeout);
        clearFrameTimer();
        worker.terminate();
        video.pause();
        video.srcObject = null;
        stream?.getTracks().forEach((track) => track.stop());
        stream = null;
        if (requestedPermission) {
          void camera.setEnabled(false).catch((error: unknown) => console.error(error));
        }
      }

      function fail(error: unknown): void {
        if (signal.aborted) return;
        stop(error);
        if (capturing) sink.error(error);
      }

      function clearFrameTimer(): void {
        window.clearTimeout(timer);
        timer = undefined;
      }

      function requestFrame(delay = 0): void {
        if (signal.aborted || !foreground || inFlight !== undefined || timer !== undefined) return;
        timer = window.setTimeout(sampleFrame, delay);
      }

      function play(reconnect = false): void {
        const token = ++generation;
        lastVideoFrameAt = performance.now();
        if (reconnect) {
          video.srcObject = null;
          video.srcObject = stream;
        }
        lastVideoTime = video.currentTime;
        void video.play().catch((error: unknown) => {
          if (
            token === generation &&
            foreground &&
            !(error instanceof DOMException && error.name === "AbortError")
          )
            fail(error);
        });
        requestFrame();
      }

      function syncForeground(): void {
        if (!capturing || signal.aborted) return;
        const next = !document.hidden && document.hasFocus();
        if (next === foreground) return;
        foreground = next;
        if (foreground) play();
        else {
          generation++;
          clearFrameTimer();
          video.pause();
        }
      }

      function sampleFrame(): void {
        timer = undefined;
        if (signal.aborted || !foreground) return;
        const t = performance.now();
        if (
          video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
          track?.muted ||
          video.currentTime === lastVideoTime
        ) {
          if (t - lastVideoFrameAt >= resumeMs) play(true);
          else requestFrame(interval);
          return;
        }

        // Sample fresh video data independently of the window compositor. The worker
        // acknowledges each frame, so a slow inference never builds up a queue.
        lastVideoTime = video.currentTime;
        lastVideoFrameAt = t;
        sampledAt = t;
        const token = generation;
        inFlight = token;
        void createImageBitmap(video)
          .then((bitmap) => {
            if (signal.aborted || token !== generation) {
              bitmap.close();
              inFlight = undefined;
              requestFrame();
              return;
            }
            const frame: FaceWorkerFrame = { bitmap, t };
            try {
              worker.postMessage(frame, [bitmap]);
            } catch (error) {
              bitmap.close();
              throw error;
            }
          })
          .catch((error: unknown) => {
            inFlight = undefined;
            if (token === generation) fail(error);
            else requestFrame();
          });
      }

      worker.onmessage = ({ data }: MessageEvent<FaceWorkerMessage>) => {
        if (signal.aborted) return;
        switch (data.type) {
          case "ready":
            window.clearTimeout(startupTimeout);
            workerIsReady();
            break;
          case "observation": {
            const token = inFlight;
            inFlight = undefined;
            try {
              if (foreground && token === generation) sink.frame(data.frame);
            } catch (error) {
              fail(error);
              break;
            }
            requestFrame(Math.max(0, interval - (performance.now() - sampledAt)));
            break;
          }
          case "error":
            fail(new Error(`Face Landmarker failed. ${data.message}`));
            break;
        }
      };
      worker.onerror = (event) =>
        fail(new Error(event.message || "The gaze worker failed to load."));
      worker.onmessageerror = () =>
        fail(new Error("The gaze worker returned an unreadable message."));
      video.onerror = () => fail(new Error("The video stream failed."));

      async function startCamera(): Promise<void> {
        await workerStarted;
        signal.throwIfAborted();
        requestedPermission = true;
        await camera.setEnabled(true);
        signal.throwIfAborted();
        const media = await navigator.mediaDevices
          .getUserMedia({
            audio: false,
            video: {
              width: { ideal: width },
              height: { ideal: height },
              frameRate: { ideal: frameRate },
            },
          })
          .catch((error: unknown) => {
            throw cameraError(error);
          });
        if (signal.aborted) {
          // Chromium may finish an OS permission prompt after the user cancels in Pollux.
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        track = media.getVideoTracks()[0];
        if (!track || track.readyState !== "live")
          throw new Error("The camera did not provide a live video track.");
        track.addEventListener("ended", () => fail(new Error("The camera disconnected.")), {
          once: true,
          signal,
        });
        track.addEventListener(
          "unmute",
          () => {
            if (foreground) play();
          },
          { signal },
        );
        window.addEventListener("focus", syncForeground, { signal });
        window.addEventListener("blur", syncForeground, { signal });
        document.addEventListener("visibilitychange", syncForeground, { signal });
        video.srcObject = media;
        capturing = true;
        syncForeground();
      }

      const ready = Promise.race([startCamera(), stopped]).catch((error: unknown) => {
        stop(error);
        throw error;
      });
      return {
        ready,
        stop,
        get profileKey() {
          const settings = track?.getSettings();
          if (!settings?.deviceId) return undefined;
          return JSON.stringify([
            settings.deviceId,
            settings.width,
            settings.height,
            settings.facingMode,
          ]);
        },
      };
    },
  };
}
