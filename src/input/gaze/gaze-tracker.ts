import type { EventBus } from "../../core/event-bus";
import type { GestureName } from "../../core/events";
import type { FaceGestureDetector } from "../../core/face-gesture-detector";
import type { FaceFrame, FaceObservation, GazePoint } from "../../core/gaze-provider";
import {
  createCalibration,
  mapCalibration,
  type CalibrationOptions,
  type CalibrationSession,
  type CalibrationTarget,
} from "./calibration";
import {
  correctGaze,
  emptyOffsets,
  learnGaze,
  type GazeLearningOptions,
  type GazeProfile,
  type GazeViewport,
} from "./gaze-profile";
import { compensateHeadPosition, gazeDirection } from "./head-compensation";
import { createOneEuroFilter, type OneEuroOptions } from "./one-euro";
import { median } from "./point-samples";

export type { GazeViewport } from "./gaze-profile";

export type CalibrationState =
  | { status: "uncalibrated" | "failed" }
  | {
      status: "calibrating";
      target: CalibrationTarget;
      progress: number;
      steady: boolean;
      retrying: boolean;
    }
  | {
      status: "calibrated";
      fitError: number;
      validationErrorPx?: number;
      motionLearned?: boolean;
      screenProjection?: boolean;
      confirmations?: number;
      keptPrevious?: boolean;
    };

export interface GazeDiagnostics {
  observedAt?: number;
  face: FaceFrame["face"];
  detectors: Readonly<Record<string, string>>;
  targetLocked: boolean;
  gazePaused: boolean;
}

interface GazeTrackerOptions {
  bus: EventBus;
  calibration: CalibrationOptions;
  smoothing: OneEuroOptions;
  detectors: readonly (readonly [GestureName, FaceGestureDetector])[];
  blinkOpenThreshold: number;
  blinkSettleMs: number;
  headPoseWeight: number;
  learning: GazeLearningOptions;
  viewport: () => GazeViewport;
  onCalibration: (state: CalibrationState) => void;
  onDiagnostics: (diagnostics: GazeDiagnostics) => void;
  onProfile: (profile: GazeProfile, newFit?: boolean) => void;
}

function viewportFraction(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function createGazeTracker(options: GazeTrackerOptions) {
  const { bus, viewport, onCalibration, onDiagnostics, headPoseWeight, detectors } = options;
  const filter = createOneEuroFilter(options.smoothing);
  const recent: GazePoint[] = [];
  let session: CalibrationSession | null = null;
  let mapping: GazeProfile | null = null;
  let lastFrameTime = -Infinity;
  let lastFaceTime = -Infinity;
  let gazeVisible = false;
  let resumeFilter = false;
  let eyesWereClosed = false;
  let blinkSettlesAt = -Infinity;
  let size = viewport();

  function resetBlinkHold(): void {
    eyesWereClosed = false;
    blinkSettlesAt = -Infinity;
  }

  function clearGaze(t: number): void {
    resetBlinkHold();
    recent.length = 0;
    resumeFilter = false;
    if (!gazeVisible) return;
    gazeVisible = false;
    bus.emit({ type: "gaze", x: 0, y: 0, confidence: 0, t });
  }

  function publishFit(keptPrevious = false): void {
    const error = mapping?.calibration.validationError;
    onCalibration(
      mapping
        ? {
            status: "calibrated",
            fitError: mapping.calibration.fitError,
            ...(error && {
              validationErrorPx: Math.hypot(
                error.x * mapping.bounds.width,
                error.y * mapping.bounds.height,
              ),
              motionLearned: Boolean(mapping.calibration.motion),
              screenProjection: Boolean(mapping.calibration.screenPlane),
            }),
            confirmations: mapping.confirmations,
            keptPrevious,
          }
        : { status: "uncalibrated" },
    );
  }

  function publishTarget(): void {
    if (session?.target) {
      onCalibration({
        status: "calibrating",
        target: session.target,
        progress: session.progress,
        steady: session.steady,
        retrying: session.retrying,
      });
    }
  }

  function updateCalibration(direction: GazePoint | null, frame: FaceFrame): void {
    if (!session) return;
    const { target, progress, steady, retrying } = session;
    const calibration = session.sample(direction, frame.t, frame.face ?? undefined);
    if (calibration === undefined) {
      if (
        session.target !== target ||
        session.progress !== progress ||
        session.steady !== steady ||
        session.retrying !== retrying
      )
        publishTarget();
      return;
    }
    const { reference } = session;
    session = null;
    if (!calibration) {
      if (mapping) publishFit(true);
      else onCalibration({ status: "failed" });
      return;
    }
    mapping = { calibration, reference, bounds: size, offsets: emptyOffsets(), confirmations: 0 };
    publishFit();
    options.onProfile(mapping, true);
  }

  function suspend(t: number): void {
    lastFrameTime = Math.max(lastFrameTime, t);
    lastFaceTime = -Infinity;
    for (const [, detector] of detectors) detector.reset();
    filter.reset();
    diagnostics(null, false, true, lastFrameTime);
    clearGaze(lastFrameTime);
    session?.suspend();
    publishTarget();
  }

  function calibrate(t: number): void {
    session = createCalibration({
      ...options.calibration,
      ...(headPoseWeight === 0 && { motionSampleMs: 0 }),
    });
    size = viewport();
    suspend(t);
  }

  function emitGaze(
    direction: GazePoint,
    face: FaceObservation,
    confidence: number,
    t: number,
  ): void {
    if (!mapping) return;
    const { calibration, bounds, offsets } = mapping;
    const fitted = mapCalibration(calibration, direction, face);
    const mapped = options.learning.enabled ? correctGaze(offsets, fitted) : fitted;
    if (!Number.isFinite(mapped.x) || !Number.isFinite(mapped.y)) {
      clearGaze(t);
      return;
    }
    const { width, height } = size;
    // The fit is relative to the viewport at calibration time. Translate through screen
    // coordinates so moving or resizing the window doesn't move the physical gaze point.
    const x = mapped.x * bounds.width + (bounds.left ?? 0) - (size.left ?? 0);
    const y = mapped.y * bounds.height + (bounds.top ?? 0) - (size.top ?? 0);
    const sample = { x: viewportFraction(x / width), y: viewportFraction(y / height) };
    if (resumeFilter) recent.length = 0;
    recent.push(sample);
    if (recent.length > 3) recent.shift();
    // An isolated landmark spike cannot pull the cursor off a fixation.
    const stable =
      recent.length === 3
        ? { x: median(recent.map(({ x }) => x)), y: median(recent.map(({ y }) => y)) }
        : sample;
    const point = filter.update(stable, t, resumeFilter);
    resumeFilter = false;
    gazeVisible = true;
    bus.emit({ type: "gaze", x: point.x * width, y: point.y * height, confidence, t });
  }

  function diagnostics(
    face: FaceFrame["face"],
    targetLocked: boolean,
    gazePaused: boolean,
    observedAt: number,
  ): void {
    onDiagnostics({
      observedAt,
      face,
      detectors: Object.fromEntries(detectors.map(([name, detector]) => [name, detector.state])),
      targetLocked,
      gazePaused,
    });
  }

  function directionOf(face: NonNullable<FaceFrame["face"]>): GazePoint {
    const direction = gazeDirection(face, headPoseWeight);
    return compensateHeadPosition(
      direction,
      face.cameraPose,
      (session ?? mapping)?.reference ?? null,
      headPoseWeight,
    );
  }

  return {
    calibrate,
    suspend,
    restore(profile: GazeProfile, t: number): boolean {
      size = viewport();
      if (profile.bounds.scale !== size.scale) return false;
      mapping = profile;
      suspend(t);
      publishFit();
      return true;
    },
    learn(expected: GazePoint, observed: GazePoint, practice: boolean): void {
      if (!mapping || session) return;
      // A point pinned against the window edge has lost its true distance to the target.
      if (
        observed.x <= 0 ||
        observed.y <= 0 ||
        observed.x >= size.width ||
        observed.y >= size.height
      )
        return;
      const { bounds } = mapping;
      const relative = ({ x, y }: GazePoint): GazePoint => ({
        x: (x + (size.left ?? 0) - (bounds.left ?? 0)) / bounds.width,
        y: (y + (size.top ?? 0) - (bounds.top ?? 0)) / bounds.height,
      });
      const next = learnGaze(
        mapping,
        relative(expected),
        relative(observed),
        options.learning,
        practice,
      );
      if (!next) return;
      mapping = next;
      options.onProfile(next);
      publishFit();
    },
    resetLearning(): void {
      if (!mapping || session) return;
      mapping = { ...mapping, offsets: emptyOffsets(), confirmations: 0 };
      options.onProfile(mapping);
      publishFit();
    },
    cancel(t: number): void {
      if (!session) return;
      session = null;
      suspend(t);
      publishFit();
    },
    reset(t: number): void {
      session = null;
      mapping = null;
      lastFrameTime = Math.max(lastFrameTime, t);
      lastFaceTime = -Infinity;
      for (const [, detector] of detectors) detector.reset();
      filter.reset();
      clearGaze(lastFrameTime);
      onDiagnostics({ face: null, detectors: {}, targetLocked: false, gazePaused: false });
      onCalibration({ status: "uncalibrated" });
    },
    frame(frame: FaceFrame): boolean {
      const { face, t } = frame;
      if (!Number.isFinite(t) || t <= lastFrameTime) return false;
      const nextSize = viewport();
      if (nextSize.width <= 0 || nextSize.height <= 0) {
        suspend(t);
        return true;
      }
      const scaleChanged = size.scale !== nextSize.scale;
      if (
        scaleChanged ||
        size.width !== nextSize.width ||
        size.height !== nextSize.height ||
        size.left !== nextSize.left ||
        size.top !== nextSize.top
      ) {
        size = nextSize;
        if (scaleChanged) mapping = null;
        if (session) calibrate(t);
        else {
          suspend(t);
          if (scaleChanged) publishFit();
        }
        return true;
      }
      const stale = t - lastFaceTime >= options.calibration.maxGapMs;
      lastFrameTime = t;
      const locked = detectors.some(([, detector]) => detector.locksTarget);
      if (!face && !stale && (locked || eyesWereClosed || t < blinkSettlesAt)) {
        // Brief tracking losses during a blink give no evidence of reopening.
        diagnostics(null, locked, true, t);
        resumeFilter = true;
        return true;
      }
      if (stale || !face) {
        resetBlinkHold();
        recent.length = 0;
        for (const [, detector] of detectors) detector.reset();
        filter.reset();
      }
      if (face) lastFaceTime = t;

      const left = face?.blendshapes["eyeBlinkLeft"];
      const right = face?.blendshapes["eyeBlinkRight"];
      const gestures = detectors.filter(([, detector]) => detector.frame(frame));
      const targetLocked = detectors.some(([, detector]) => detector.locksTarget);
      const closure = viewportFraction(Math.max(left ?? 0, right ?? 0));
      const eyesClosed = closure > options.blinkOpenThreshold;
      if (eyesWereClosed && !eyesClosed) blinkSettlesAt = t + options.blinkSettleMs;
      eyesWereClosed = eyesClosed;
      const eyesSettling = eyesClosed || t < blinkSettlesAt;
      const gazePaused = face !== null && (targetLocked || eyesSettling || gestures.length > 0);

      // Publish the lock before dispatching a gesture so it sees the pre-blink target.
      diagnostics(face, targetLocked, gazePaused || !face, t);

      // Closed-eye iris positions are unreliable even when only one eye is closed.
      const usable = session ? !eyesSettling && gestures.length === 0 : !gazePaused;
      const direction = face && usable ? directionOf(face) : null;

      if (session) updateCalibration(direction, frame);
      else if (!gazePaused && direction && face) emitGaze(direction, face, 1 - closure, t);
      // Keep the last displayed point without publishing a sample that could dwell or scroll.
      else if (gazePaused && !stale) resumeFilter = true;
      else clearGaze(t);

      for (const [name] of gestures) bus.emit({ type: "gesture", name, t });
      return true;
    },
  };
}
