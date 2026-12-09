import defaults from "../../../defaults/config.json";
import type { ActionArgs } from "../../core/actions";
import { describeError } from "../errors";
import type { Runtime } from "../runtime";
import { createStore, type Store } from "../store";
import {
  startFeedbackTelemetry,
  type FeedbackData,
  type FeedbackMarker,
} from "./feedback-telemetry";
import { recordWindow } from "./window-recording";

interface Review {
  data: FeedbackData;
  video: Blob;
  screen: { width: number; height: number; startedAtMs: number };
  durationMs: number;
  reason: string | null;
  note: string;
}

export type FeedbackState =
  | { phase: "idle"; savedPath?: string; error?: string }
  | { phase: "starting" | "finishing" }
  | { phase: "recording"; foreground: boolean; marker: FeedbackMarker | null; count: number }
  | { phase: "review"; open: boolean; review: Review; saving: boolean; error: string | null };

export interface FeedbackRuntime {
  state: Store<FeedbackState>;
  recordAction(name: string, args?: ActionArgs): void;
  dispose(): void;
}

interface Recording {
  id: string;
  telemetry: ReturnType<typeof startFeedbackTelemetry>;
  screen: ReturnType<typeof recordWindow>;
  timer: ReturnType<typeof setTimeout>;
}

type FeedbackDependencies = Pick<
  Runtime,
  "actions" | "bus" | "config" | "gaze" | "state" | "folderPicker"
> & { bridge: Pick<Runtime["bridge"], "feedback"> };

const feedbackTargets = {
  "feedback:start": "feedback.start",
  "feedback:stop": "feedback.stop",
  "feedback:review": "feedback.review",
  "feedback:save": "feedback.save",
  "feedback:discard": "feedback.discard",
  "feedback:close": "feedback.review.close",
  "feedback:play": "feedback.review.play",
} as const;

function feedbackTarget(value: unknown): value is keyof typeof feedbackTargets {
  return typeof value === "string" && Object.hasOwn(feedbackTargets, value);
}

export function registerFeedbackActions(
  dependencies: FeedbackDependencies,
  openScreen = recordWindow,
): FeedbackRuntime {
  const { actions, bridge, config } = dependencies;
  const state = createStore<FeedbackState>({ phase: "idle" });
  let pending: symbol | null = null;
  let active: Recording | null = null;
  let disposed = false;

  const capped = (
    key: {
      [Key in keyof typeof defaults]: (typeof defaults)[Key] extends number ? Key : never;
    }[keyof typeof defaults],
  ) => Math.max(1, Math.min(defaults[key], config.get(key)));

  function endCapture(id: string): void {
    // A departing renderer can lose its IPC connection before the stop is acknowledged.
    void bridge.feedback.end(id).catch(() => undefined);
  }

  actions.register("feedback.start", async () => {
    if (disposed || state.get().phase !== "idle") return;
    const token = Symbol();
    pending = token;
    state.update(() => ({ phase: "starting" }));
    let id: string | undefined;
    let telemetry: Recording["telemetry"] | undefined;
    try {
      const captureId = await bridge.feedback.begin();
      id = captureId;
      if (pending !== token) {
        endCapture(captureId);
        return;
      }
      const startedAt = performance.now();
      const log = startFeedbackTelemetry(dependencies, startedAt);
      telemetry = log;
      pending = null;
      state.update(() => ({ phase: "recording", foreground: true, marker: null, count: 0 }));
      const screen = openScreen({
        fps: capped("feedback.screen_fps"),
        maxSize: capped("feedback.screen_max_size_px"),
        bitrate: capped("feedback.screen_bitrate"),
        maxBytes: capped("feedback.max_video_bytes"),
        capture: () => bridge.feedback.captureFrame(captureId),
        onFrame: (frame) => log.screenFrame(frame),
        caption: () => log.caption(),
        onForeground(foreground) {
          log.foreground(foreground);
          state.update((current) =>
            current.phase === "recording" ? { ...current, foreground } : current,
          );
        },
        onStopNeeded(reason) {
          void stopRecording(reason);
        },
      });
      active = {
        id: captureId,
        telemetry: log,
        screen,
        timer: setTimeout(
          () => void stopRecording("Reached the recording time limit."),
          capped("feedback.max_recording_ms"),
        ),
      };
    } catch (error) {
      if (id) endCapture(id);
      telemetry?.finish();
      if (pending !== token && !telemetry) return;
      pending = null;
      state.update(() => ({ phase: "idle", error: describeError(error) }));
    }
  });

  async function stopRecording(reason: string | null): Promise<void> {
    if (pending) {
      pending = null;
      state.update(() => ({ phase: "idle" }));
      return;
    }
    const recording = active;
    if (!recording) return;
    active = null;
    clearTimeout(recording.timer);
    const durationMs = recording.telemetry.elapsed();
    const data = recording.telemetry.finish();
    endCapture(recording.id);
    state.update(() => ({ phase: "finishing" }));
    let video: Blob;
    try {
      video = await recording.screen.stop();
    } catch {
      video = new Blob();
    }
    if (disposed) return;
    state.update(() => ({
      phase: "review",
      open: true,
      saving: false,
      error: null,
      review: {
        data,
        video,
        screen: {
          startedAtMs: recording.telemetry.elapsed(recording.screen.startedAt),
          width: recording.screen.width,
          height: recording.screen.height,
        },
        durationMs,
        reason,
        note: "",
      },
    }));
    if (actions.has("gaze.clutch.release")) await actions.run("gaze.clutch.release");
  }

  actions.register("feedback.stop", () => stopRecording(null));
  actions.register("feedback.activate", ({ args }) => {
    const { targetId } = args;
    if (targetId === "feedback:worked") return actions.run("feedback.mark", { kind: "worked" });
    if (targetId === "feedback:problem") return actions.run("feedback.mark", { kind: "problem" });
    if (feedbackTarget(targetId)) return actions.run(feedbackTargets[targetId]);
  });
  actions.register("feedback.mark", ({ args }) => {
    const kind = args.kind;
    if (!active || (kind !== "worked" && kind !== "problem")) return;
    const marker = active.telemetry.mark(kind);
    state.update((current) =>
      current.phase === "recording" ? { ...current, marker, count: current.count + 1 } : current,
    );
  });
  actions.register("feedback.review", () => {
    state.update((current) => (current.phase === "review" ? { ...current, open: true } : current));
  });
  actions.register("feedback.review.close", () => {
    state.update((current) =>
      current.phase === "review" && !current.saving ? { ...current, open: false } : current,
    );
  });
  actions.register("feedback.note", ({ args }) => {
    const { text } = args;
    if (typeof text !== "string") return;
    state.update((current) =>
      current.phase === "review" && !current.saving
        ? {
            ...current,
            review: { ...current.review, note: text.slice(0, capped("feedback.max_note_chars")) },
          }
        : current,
    );
  });
  actions.register("feedback.discard", () => {
    state.update((current) =>
      current.phase === "review" && !current.saving ? { phase: "idle" } : current,
    );
  });
  actions.register("feedback.save", async () => {
    const current = state.get();
    if (current.phase !== "review" || current.saving) return;
    const { review } = current;
    state.update(() => ({ ...current, saving: true, error: null }));
    try {
      const report = JSON.stringify({
        version: 1,
        durationMs: review.durationMs,
        screen: review.video.size > 0 ? { file: "screen.webm", ...review.screen } : null,
        note: review.note.trim(),
        stopReason: review.reason,
        ...review.data,
      });
      const savedPath = await bridge.feedback.save(report, await review.video.arrayBuffer());
      if (!disposed) state.update(() => ({ phase: "idle", savedPath }));
    } catch (error) {
      if (!disposed)
        state.update(() => ({ ...current, saving: false, error: describeError(error) }));
    }
  });

  return {
    state,
    recordAction(name, args) {
      active?.telemetry.action(name, args);
    },
    dispose() {
      disposed = true;
      pending = null;
      if (!active) return;
      const recording = active;
      active = null;
      clearTimeout(recording.timer);
      recording.telemetry.finish();
      endCapture(recording.id);
      void recording.screen.stop().catch(() => undefined);
    },
  };
}
