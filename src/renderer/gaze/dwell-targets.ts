import type { GazePoint } from "../../core/gaze-provider";
import { stablePoint } from "../../input/gaze/point-samples";
import type { Runtime } from "../runtime";

interface TimedPoint extends GazePoint {
  t: number;
}

interface DwellTargetOptions {
  targetAt: (x: number, y: number, t: number, previous: string | null) => string | null;
  highlight: (targetId: string | null) => void;
  available: () => boolean;
  confirm?: (targetId: string, sample: GazePoint | null) => void;
  sampleFor?: (targetId: string) => boolean;
  practice?: boolean;
  feedbackReview?: boolean;
}

export function registerDwellTargets(
  {
    bus,
    config,
    gaze,
    feedback,
  }: Pick<Runtime, "bus" | "config" | "gaze"> & Partial<Pick<Runtime, "feedback">>,
  {
    targetAt,
    highlight,
    available,
    confirm,
    sampleFor,
    practice = false,
    feedbackReview = false,
  }: DwellTargetOptions,
) {
  let target: {
    id: string;
    since: number;
    last: number;
    dwelled: boolean;
    samples: TimedPoint[];
  } | null = null;
  let locked = gaze.diagnostics.get().targetLocked;

  function enabled(): boolean {
    const state = gaze.state.get();
    const recording = feedback?.state.get();
    const reviewing = recording?.phase === "review" && recording.open;
    return (
      state.camera === "on" &&
      state.foreground &&
      state.calibration.status === "calibrated" &&
      Boolean(state.practice) === practice &&
      reviewing === feedbackReview &&
      available()
    );
  }

  function reset(): void {
    const wasHighlighted = target?.dwelled;
    target = null;
    if (wasHighlighted) highlight(null);
  }

  function checkEnabled(): void {
    if (!enabled()) reset();
  }
  const disposeState = gaze.state.subscribe(checkEnabled);
  const disposeFeedback = feedback?.state.subscribe(checkEnabled);
  const disposeDiagnostics = gaze.diagnostics.subscribe(() => {
    const { targetLocked, gazePaused } = gaze.diagnostics.get();
    if (!targetLocked && (locked || gazePaused)) reset();
    locked = targetLocked;
  });
  const disposeDwell = bus.on("dwell", ({ targetId, t }) => {
    if (locked || !target || target.id !== targetId || target.last !== t) return;
    target.dwelled = true;
    highlight(targetId);
  });
  const disposeGaze = bus.on("gaze", ({ x, y, confidence, t }) => {
    if (locked || (target && t <= target.last)) return;
    const id = confidence > 0 && enabled() ? targetAt(x, y, t, target?.id ?? null) : null;
    if (!id) {
      reset();
      return;
    }
    if (!target || target.id !== id || t - target.last >= config.get("gaze.max_frame_gap_ms")) {
      reset();
      target = { id, since: t, last: t, dwelled: false, samples: [] };
    }
    target.last = t;
    if (sampleFor?.(id)) {
      const { samples } = target;
      const earliest = t - Math.max(0, config.get("gaze.learning.sample_ms"));
      samples.push({ x, y, t });
      while (samples[1] && samples[1].t <= earliest) samples.shift();
    }
    const dwellMs = config.get("gestures.dwell_ms");
    if (!target.dwelled && dwellMs > 0 && t - target.since >= dwellMs) {
      bus.emit({ type: "dwell", targetId: id, x, y, t });
    }
  });
  const disposeGesture = bus.on("gesture", ({ name }) => {
    if (!confirm || name !== "double_blink" || !locked || !target?.dwelled || !enabled()) return;
    const { id, samples, last } = target;
    const sample =
      samples[0] &&
      last - samples[0].t >= config.get("gaze.learning.sample_ms") &&
      samples.length >= config.get("gaze.learning.min_samples")
        ? stablePoint(samples, config.get("gaze.learning.max_jitter_px"))
        : null;
    reset();
    confirm(id, sample);
  });

  return {
    reset,
    dispose() {
      disposeGesture();
      disposeGaze();
      disposeDwell();
      disposeDiagnostics();
      disposeState();
      disposeFeedback?.();
      reset();
    },
  };
}
