import type { FeedbackScreenFrame } from "./feedback-telemetry";

interface Options {
  fps: number;
  maxSize: number;
  bitrate: number;
  maxBytes: number;
  capture: () => Promise<ArrayBuffer | null>;
  onFrame: (frame: FeedbackScreenFrame) => void;
  caption: () => [string, string];
  onForeground: (active: boolean) => void;
  onStopNeeded: (message: string) => void;
}

export function recordWindow(options: Options) {
  const interval = 1000 / options.fps;
  const canvas = document.createElement("canvas");
  const ratio = Math.min(1, options.maxSize / Math.max(innerWidth, innerHeight));
  const colors = getComputedStyle(document.documentElement);
  const captionHeight = Math.max(
    0,
    Number.parseFloat(colors.getPropertyValue("--pollux-feedback-caption-height")) || 0,
  );
  const viewportHeight = Math.max(1, Math.round(innerHeight * ratio));
  canvas.width = Math.max(1, Math.round(innerWidth * ratio));
  canvas.height = viewportHeight + captionHeight;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Pollux couldn't start screen recording.");
  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
  const controller = new AbortController();
  const { signal } = controller;
  const chunks: Blob[] = [];
  let bytes = 0;
  let timer: number | undefined;
  let inFlight = false;
  let foreground: boolean | undefined;
  let generation = 0;
  let sawWindow = false;
  let finishVideo: (video: Blob) => void = () => undefined;
  const finished = new Promise<Blob>((resolve) => {
    finishVideo = resolve;
  });
  const startedAt = performance.now();
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, {
      mimeType: "video/webm",
      videoBitsPerSecond: options.bitrate,
    });
    recorder.addEventListener("dataavailable", ({ data }) => {
      if (data.size === 0) return;
      if (bytes + data.size > options.maxBytes) {
        options.onStopNeeded("Reached the screen recording size limit.");
        return;
      }
      bytes += data.size;
      chunks.push(data);
    });
    recorder.addEventListener(
      "stop",
      () => {
        track.stop();
        finishVideo(new Blob(sawWindow ? chunks : [], { type: "video/webm" }));
      },
      { once: true },
    );
    recorder.addEventListener(
      "error",
      () => {
        options.onStopNeeded("Screen recording stopped early.");
      },
      { once: true },
    );
    recorder.start(1000);
  } catch (error) {
    track.stop();
    throw error;
  }

  function schedule(delay = 0): void {
    if (!signal.aborted && foreground && !inFlight && timer === undefined) {
      timer = window.setTimeout(() => void sample(), delay);
    }
  }

  function background(label: string): void {
    if (!context) return;
    context.fillStyle = colors.getPropertyValue("--pollux-bg").trim();
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = colors.getPropertyValue("--pollux-fg").trim();
    context.font = `${colors.getPropertyValue("--pollux-font-size-large")} ${colors.getPropertyValue("--pollux-font-ui")}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(label, canvas.width / 2, canvas.height / 2, canvas.width);
    track.requestFrame();
  }

  function drawCaption(): void {
    if (!context) return;
    context.fillStyle = colors.getPropertyValue("--pollux-bg-raised").trim();
    context.fillRect(0, 0, canvas.width, captionHeight);
    context.fillStyle = colors.getPropertyValue("--pollux-fg").trim();
    context.font = `${colors.getPropertyValue("--pollux-font-size")} ${colors.getPropertyValue("--pollux-font-mono")}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    const [eyes, cursor] = options.caption();
    context.fillText(eyes, canvas.width / 2, captionHeight / 3, canvas.width);
    context.fillText(cursor, canvas.width / 2, (captionHeight * 2) / 3, canvas.width);
  }

  function syncForeground(active = !document.hidden && document.hasFocus()): void {
    if (active === foreground) return;
    foreground = active;
    generation++;
    options.onForeground(active);
    if (active) schedule();
    else {
      window.clearTimeout(timer);
      timer = undefined;
      background("Pollux is in the background");
    }
  }

  async function sample(): Promise<void> {
    timer = undefined;
    if (signal.aborted || !foreground) return;
    inFlight = true;
    const current = generation;
    const requestedAt = performance.now();
    const viewport = { width: innerWidth, height: innerHeight, scale: devicePixelRatio };
    try {
      const data = await options.capture();
      if (!data || signal.aborted || generation !== current) return;
      const bitmap = await createImageBitmap(new Blob([data], { type: "image/jpeg" }));
      try {
        if (!context || signal.aborted || generation !== current) return;
        const scale = Math.min(canvas.width / bitmap.width, viewportHeight / bitmap.height);
        const width = bitmap.width * scale;
        const height = bitmap.height * scale;
        const picture = {
          x: (canvas.width - width) / 2,
          y: captionHeight + (viewportHeight - height) / 2,
          width,
          height,
        };
        context.fillStyle = colors.getPropertyValue("--pollux-bg").trim();
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, picture.x, picture.y, width, height);
        drawCaption();
        track.requestFrame();
        sawWindow = true;
        options.onFrame({ requestedAt, viewport, picture });
      } finally {
        bitmap.close();
      }
    } catch {
      if (!signal.aborted && generation === current)
        options.onStopNeeded("Screen capture stopped early.");
    } finally {
      inFlight = false;
      schedule(Math.max(0, interval - (performance.now() - requestedAt)));
    }
  }

  window.addEventListener("blur", () => syncForeground(false), { signal });
  window.addEventListener("focus", () => syncForeground(), { signal });
  document.addEventListener("visibilitychange", () => syncForeground(), { signal });
  background("Starting Pollux recording");
  syncForeground();

  return {
    startedAt,
    width: canvas.width,
    height: canvas.height,
    stop(): Promise<Blob> {
      controller.abort();
      window.clearTimeout(timer);
      if (recorder.state !== "inactive") recorder.stop();
      return finished;
    },
  };
}
