import type { FaceObservation, GazePoint } from "../../core/gaze-provider";
import {
  calibrationReading,
  fitCalibration,
  predictCalibration,
  type CalibrationPair,
  type CalibrationReading,
  type GazeCalibration,
} from "./calibration-model";
import type { HeadReference } from "./head-compensation";
import { fitHeadMotion, medianHeadPosition } from "./head-motion";
import { median, stablePoint } from "./point-samples";
import { fitScreenPlane, medianEyeRays, projectScreenPlane } from "./screen-plane";

export { mapCalibration, type GazeCalibration } from "./calibration-model";

export interface CalibrationOptions {
  inset: number;
  settleMs: number;
  sampleMs: number;
  minSamples: number;
  maxGapMs: number;
  minSpread: number;
  maxFitError: number;
  maxJitter: number;
  curvePenalty: number;
  eyePenalty: number;
  motionSampleMs: number;
  motionPenalty: number;
  minDepthSpan: number;
}

export interface CalibrationTarget extends GazePoint {
  phase: "fit" | "motion" | "verify";
  number: number;
  total: number;
}

export interface CalibrationSession {
  readonly target: CalibrationTarget | null;
  readonly reference: HeadReference | null;
  readonly progress: number;
  readonly steady: boolean;
  readonly retrying: boolean;
  suspend(): void;
  /** Undefined while collecting, null if the final fit failed. */
  sample(
    direction: GazePoint | null,
    t: number,
    face?: FaceObservation,
  ): GazeCalibration | null | undefined;
}

interface CalibrationSample extends CalibrationReading {
  t: number;
}

function calibrationTargets(inset: number, includeMotion: boolean): CalibrationTarget[] {
  const far = 1 - inset;
  const center = { x: 0.5, y: 0.5 };
  const fit = [
    center,
    { x: inset, y: inset },
    { x: 0.5, y: inset },
    { x: far, y: inset },
    { x: far, y: 0.5 },
    { x: far, y: far },
    { x: 0.5, y: far },
    { x: inset, y: far },
    { x: inset, y: 0.5 },
  ];
  const nearTest = (0.5 + inset) / 2;
  const farTest = 1 - nearTest;
  const verify = [
    { x: nearTest, y: inset },
    { x: far, y: nearTest },
    { x: farTest, y: far },
    { x: inset, y: farTest },
  ];
  const steps = [
    ...fit.map((point) => ({ ...point, phase: "fit" as const })),
    ...(includeMotion ? [{ ...center, phase: "motion" as const }] : []),
    ...verify.map((point) => ({ ...point, phase: "verify" as const })),
  ];
  return steps.map((point, i) => ({ ...point, number: i + 1, total: steps.length }));
}

function summarize(
  samples: readonly CalibrationSample[],
  direction: GazePoint,
): CalibrationReading {
  const positions = samples.flatMap(({ position }) => (position ? [position] : []));
  const position = medianHeadPosition(positions);
  const channel = samples.flatMap(({ eyes }) => (eyes ? [eyes] : []));
  const eyes =
    channel.length > samples.length / 2
      ? channel[0]!.map((_, i) => median(channel.map((values) => values[i]!)))
      : undefined;
  const rays = samples.flatMap((sample) => (sample.rays ? [sample.rays] : []));
  return {
    direction,
    ...(position && { position }),
    ...(eyes && { eyes }),
    ...(rays.length > samples.length / 2 && { rays: medianEyeRays(rays) }),
  };
}

function movementFixations(
  samples: readonly CalibrationSample[],
  target: GazePoint,
  { sampleMs, minSamples }: CalibrationOptions,
): CalibrationPair[] {
  const windows = new Map<number, CalibrationSample[]>();
  for (const sample of samples) {
    const bucket = Math.floor((sample.t - samples[0]!.t) / sampleMs);
    const window = windows.get(bucket) ?? [];
    window.push(sample);
    windows.set(bucket, window);
  }
  return [...windows.values()].flatMap((window) => {
    if (window.length < minSamples) return [];
    const direction = {
      x: median(window.map((sample) => sample.direction.x)),
      y: median(window.map((sample) => sample.direction.y)),
    };
    return [{ target, ...summarize(window, direction) }];
  });
}

function predictionError(calibration: GazeCalibration, pair: CalibrationPair): GazePoint {
  // Verify the projection itself here. Runtime can fall back if an eye is obscured.
  const point = calibration.screenPlane
    ? projectScreenPlane(calibration.screenPlane, pair.rays)
    : predictCalibration(calibration, pair);
  return point
    ? { x: point.x - pair.target.x, y: point.y - pair.target.y }
    : { x: Infinity, y: Infinity };
}

function verifiedFit(
  candidates: readonly GazeCalibration[],
  checks: readonly CalibrationPair[],
): GazeCalibration | null {
  let best: GazeCalibration | null = null;
  let bestError = Infinity;
  for (const candidate of candidates) {
    const errors = checks.map((check) => predictionError(candidate, check));
    const xx = errors.reduce((sum, { x }) => sum + x ** 2, 0) / errors.length;
    const yy = errors.reduce((sum, { y }) => sum + y ** 2, 0) / errors.length;
    if (xx + yy < bestError) {
      bestError = xx + yy;
      best = { ...candidate, validationError: { x: Math.sqrt(xx), y: Math.sqrt(yy) } };
    }
  }
  return best;
}

export function createCalibration(options: CalibrationOptions): CalibrationSession {
  const { inset, settleMs, sampleMs, minSamples, maxGapMs, maxJitter, motionSampleMs } = options;
  const targets = calibrationTargets(inset, motionSampleMs > 0);
  const pairs: CalibrationPair[] = [];
  const checks: CalibrationPair[] = [];
  let candidates: GazeCalibration[] = [];
  const samples: CalibrationSample[] = [];
  let reference: HeadReference | null = null;
  let targetIndex = 0;
  let startedAt = 0;
  let lastSampleAt: number | null = null;
  let progress = 0;
  let steady = true;
  let retrying = false;

  function suspend(): void {
    lastSampleAt = null;
    samples.length = 0;
    progress = 0;
    steady = true;
  }

  function advance(): void {
    targetIndex++;
    retrying = false;
    suspend();
  }

  function fail(): null {
    targetIndex = targets.length;
    suspend();
    return null;
  }

  return {
    get target() {
      return targets[targetIndex] ?? null;
    },
    get reference() {
      return reference;
    },
    get progress() {
      return progress;
    },
    get steady() {
      return steady;
    },
    get retrying() {
      return retrying;
    },
    suspend,
    sample(direction, t, face) {
      const target = targets[targetIndex];
      if (!target || !direction || !Number.isFinite(t)) return;
      if (!Number.isFinite(direction.x) || !Number.isFinite(direction.y)) return;
      if (lastSampleAt !== null && t <= lastSampleAt) return;
      const moving = target.phase === "motion";
      // Fixations require a continuous reading. The head sweep can keep usable
      // intervals from either side of a blink or a momentary tracking loss.
      if (lastSampleAt === null || (!moving && t - lastSampleAt > maxGapMs)) {
        suspend();
        startedAt = t;
      }
      lastSampleAt = t;
      if (t < startedAt + settleMs) return;
      samples.push({ ...calibrationReading(direction, face), t });

      if (moving) {
        progress = Math.min(
          (t - startedAt - settleMs) / motionSampleMs,
          samples.length / minSamples,
          1,
        );
        if (progress < 1) return;
        const movement = movementFixations(samples, target, options);
        const neutral = pairs[0];
        if (neutral?.position) {
          const motion = fitHeadMotion(
            { direction: neutral.direction, ...neutral.position },
            movement.flatMap(({ direction, position }) =>
              position ? [{ direction, ...position }] : [],
            ),
            options.motionPenalty,
          );
          if (motion) candidates.unshift(...fitCalibration(pairs, options, motion));
        }
        if (neutral?.rays && candidates[0]) {
          const geometry = [...pairs, ...movement].flatMap(({ target, rays }) =>
            rays ? [{ target, rays }] : [],
          );
          const projected = fitScreenPlane(
            geometry,
            options.minDepthSpan,
            options.motionPenalty,
            options.maxFitError,
          );
          if (projected) candidates.push({ ...candidates[0], ...projected });
        }
        advance();
        return candidates.length === 0 ? fail() : undefined;
      }

      while (samples.length > minSamples && samples[1]!.t <= t - sampleMs) samples.shift();
      progress = Math.min((t - samples[0]!.t) / sampleMs, samples.length / minSamples, 1);
      if (progress < 1) return;
      const measured = stablePoint(
        samples.map((sample) => sample.direction),
        maxJitter,
      );
      steady = measured !== null;
      if (!measured) return;

      const pair = { target, ...summarize(samples, measured) };
      if (target.phase === "fit") {
        if (pairs.length === 0 && pair.position?.pose) {
          reference = { direction: measured, pose: pair.position.pose };
        }
        pairs.push(pair);
        advance();
        if (targets[targetIndex]?.phase !== "fit") {
          candidates = fitCalibration(pairs, options);
          if (candidates.length === 0 && targets[targetIndex]?.phase !== "motion") return fail();
        }
        return;
      }

      const verified = candidates.filter((candidate) => {
        const { x, y } = predictionError(candidate, pair);
        return Math.hypot(x, y) <= options.maxFitError;
      });
      if (verified.length === 0) {
        if (retrying) return fail();
        retrying = true;
        suspend();
        return;
      }
      candidates = verified;
      checks.push(pair);
      advance();
      if (targetIndex === targets.length) return verifiedFit(candidates, checks);
    },
  };
}
