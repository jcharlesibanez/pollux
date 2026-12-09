import type { EyeRays, FaceObservation, GazePoint } from "../../core/gaze-provider";
import { projectGaze, regressGaze, type GazeCoefficients } from "./gaze-regression";
import { correctHeadMotion, type HeadMotionFit, type HeadPosition } from "./head-motion";
import { projectScreenPlane, type ScreenPlaneFit } from "./screen-plane";

interface GazeMap extends GazeCoefficients {
  origin: GazePoint;
  scale: number;
  eyeOrigin?: number[];
}

export interface GazeCalibration extends GazeMap {
  /** RMS residual at the fitting dots, in normalized viewport coordinates. */
  fitError: number;
  /** RMS error along each screen axis at the separate verification dots. */
  validationError?: GazePoint;
  eyeMap?: GazeMap;
  motion?: HeadMotionFit;
  screenPlane?: ScreenPlaneFit;
}

export interface CalibrationReading {
  direction: GazePoint;
  eyes?: number[];
  position?: HeadPosition;
  rays?: EyeRays;
}

export interface CalibrationPair extends CalibrationReading {
  target: GazePoint;
}

interface FitOptions {
  minSpread: number;
  maxFitError: number;
  curvePenalty: number;
  eyePenalty: number;
}

export const eyeFeatureCount = 4;

export function calibrationReading(
  direction: GazePoint,
  face?: FaceObservation,
): CalibrationReading {
  const left = face?.eyeOffsets?.left;
  const right = face?.eyeOffsets?.right;
  const lids = face?.eyeLids;
  const eyes =
    left && right && lids?.left && lids.right
      ? [
          (left.x - right.x) / 2,
          (left.y - right.y) / 2,
          (lids.left.center + lids.right.center) / 2,
          (lids.left.opening + lids.right.opening) / 2,
        ]
      : undefined;
  const position =
    face && Number.isFinite(face.head.x) && Number.isFinite(face.head.y)
      ? { head: face.head, ...(face.cameraPose && { pose: face.cameraPose }) }
      : undefined;
  return {
    direction,
    ...(eyes?.every(Number.isFinite) && { eyes }),
    ...(position && { position }),
    ...(face?.eyeRays && { rays: face.eyeRays }),
  };
}

function termsFor(
  { direction, eyes }: CalibrationReading,
  { origin, scale, eyeOrigin }: Omit<GazeMap, keyof GazeCoefficients>,
  curved: boolean,
): number[] {
  const x = (direction.x - origin.x) / scale;
  const y = (direction.y - origin.y) / scale;
  const terms = curved ? [1, x, y, x * x, x * y, y * y] : [1, x, y];
  if (eyes && eyeOrigin) terms.push(...eyes.map((value, i) => (value - eyeOrigin[i]!) / scale));
  return terms;
}

function predict(map: GazeMap, reading: CalibrationReading): GazePoint {
  const curved = map.horizontal.length - (map.eyeOrigin?.length ?? 0) === 6;
  return projectGaze(map, termsFor(reading, map, curved));
}

function withHeadCorrection<T extends CalibrationReading>(reading: T, motion?: HeadMotionFit): T {
  return { ...reading, direction: correctHeadMotion(motion, reading.direction, reading.position) };
}

export function mapCalibration(
  calibration: GazeCalibration,
  direction: GazePoint,
  face?: FaceObservation,
): GazePoint {
  return predictCalibration(calibration, calibrationReading(direction, face));
}

export function predictCalibration(
  calibration: GazeCalibration,
  reading: CalibrationReading,
): GazePoint {
  if (calibration.screenPlane) {
    const projected = projectScreenPlane(calibration.screenPlane, reading.rays);
    if (projected) return projected;
  }
  const map = reading.eyes && calibration.eyeMap ? calibration.eyeMap : calibration;
  return predict(map, withHeadCorrection(reading, calibration.motion));
}

function fit(
  pairs: readonly CalibrationPair[],
  minSpread: number,
  curvePenalty: number,
  eyePenalty = 0,
): GazeMap | null {
  const origin = {
    x: pairs.reduce((sum, { direction }) => sum + direction.x, 0) / pairs.length,
    y: pairs.reduce((sum, { direction }) => sum + direction.y, 0) / pairs.length,
  };
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const { direction } of pairs) {
    const x = direction.x - origin.x;
    const y = direction.y - origin.y;
    xx += x * x;
    xy += x * y;
    yy += y * y;
  }
  // Each input axis needs enough independent variation to support a 2D map.
  const variance = Math.max(xx, yy);
  if (xx * yy - xy * xy <= pairs.length * minSpread ** 2 * variance) return null;
  const scale = Math.sqrt(variance / pairs.length);
  const curved = curvePenalty > 0;
  const penalties = [0, 0, 0];
  if (curved) penalties.push(curvePenalty, curvePenalty, curvePenalty);
  const map: Omit<GazeMap, keyof GazeCoefficients> = { origin, scale };
  if (eyePenalty > 0) {
    if (pairs.some(({ eyes }) => !eyes)) return null;
    map.eyeOrigin = Array.from(
      { length: eyeFeatureCount },
      (_, i) => pairs.reduce((sum, { eyes }) => sum + eyes![i]!, 0) / pairs.length,
    );
    penalties.push(...map.eyeOrigin.map(() => eyePenalty));
  }
  const rows = pairs.map((pair) => ({ target: pair.target, terms: termsFor(pair, map, curved) }));
  const coefficients = regressGaze(rows, penalties);
  return coefficients ? { ...map, ...coefficients } : null;
}

function squaredError(map: GazeMap, pair: CalibrationPair): number {
  const predicted = predict(map, pair);
  return (predicted.x - pair.target.x) ** 2 + (predicted.y - pair.target.y) ** 2;
}

function heldOutError(
  pairs: readonly CalibrationPair[],
  minSpread: number,
  curvePenalty: number,
  eyePenalty = 0,
): number {
  return (
    pairs.reduce((sum, pair, i) => {
      const others = pairs.filter((_, j) => j !== i);
      const map = fit(others, minSpread, curvePenalty, eyePenalty);
      return sum + (map ? squaredError(map, pair) : Infinity);
    }, 0) / pairs.length
  );
}

export function fitCalibration(
  observed: readonly CalibrationPair[],
  { minSpread, maxFitError, curvePenalty, eyePenalty }: FitOptions,
  motion?: HeadMotionFit,
): GazeCalibration[] {
  const pairs = observed.map((pair) => withHeadCorrection(pair, motion));
  const linear = fit(pairs, minSpread, 0);
  if (!linear) return [];
  const rms = (map: GazeMap) =>
    Math.sqrt(pairs.reduce((sum, pair) => sum + squaredError(map, pair), 0) / pairs.length);

  let base = linear;
  let usedCurve = 0;
  const linearError = rms(linear);
  let eyeMap: GazeMap | undefined;
  if (linearError > Number.EPSILON) {
    // More features only earn their place if they improve predictions on unseen dots.
    let error = heldOutError(pairs, minSpread, 0);
    if (curvePenalty > 0) {
      const curveError = heldOutError(pairs, minSpread, curvePenalty);
      if (curveError < error && curveError <= maxFitError ** 2) {
        base = fit(pairs, minSpread, curvePenalty) ?? linear;
        usedCurve = curvePenalty;
        error = curveError;
      }
    }
    if (eyePenalty > 0 && pairs.every(({ eyes }) => eyes !== undefined)) {
      const eyeError = heldOutError(pairs, minSpread, usedCurve, eyePenalty);
      if (eyeError < error && eyeError <= maxFitError ** 2) {
        eyeMap = fit(pairs, minSpread, usedCurve, eyePenalty) ?? undefined;
      }
    }
  }
  const pose = motion ? { motion } : {};
  // Even when a more detailed map looks better during fitting, let the separate
  // check dots prefer the simpler map if it predicts them more accurately.
  const candidates: GazeCalibration[] = [{ ...base, ...pose, fitError: rms(base) }];
  if (eyeMap) candidates.unshift({ ...base, ...pose, eyeMap, fitError: rms(eyeMap) });
  return candidates.filter(({ fitError }) => fitError <= maxFitError);
}
