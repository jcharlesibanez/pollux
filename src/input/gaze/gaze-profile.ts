import type { GazePoint } from "../../core/gaze-provider";
import type { GazeCalibration } from "./calibration";
import type { HeadReference } from "./head-compensation";

export interface GazeViewport {
  width: number;
  height: number;
  left?: number;
  top?: number;
  scale?: number;
}

export interface GazeProfile {
  calibration: GazeCalibration;
  reference: HeadReference | null;
  bounds: GazeViewport;
  offsets: GazePoint[];
  confirmations: number;
}

export interface GazeLearningOptions {
  enabled: boolean;
  maxOffset: number;
  maxError: number;
  practiceGain: number;
  buttonGain: number;
}

export function emptyOffsets(): GazePoint[] {
  return Array.from({ length: 9 }, () => ({ x: 0, y: 0 }));
}

// Bilinear interpolation keeps small, local corrections continuous across the viewport.
function offsetWeights({ x, y }: GazePoint): number[] {
  const axis = (value: number, index: number) =>
    Math.max(0, 1 - Math.abs(Math.max(0, Math.min(1, value)) * 2 - index));
  return Array.from({ length: 9 }, (_, i) => axis(x, i % 3) * axis(y, Math.floor(i / 3)));
}

export function correctGaze(offsets: readonly GazePoint[], point: GazePoint): GazePoint {
  const weights = offsetWeights(point);
  return offsets.reduce(
    (p, { x, y }, i) => ({ x: p.x + x * weights[i]!, y: p.y + y * weights[i]! }),
    point,
  );
}

export function learnGaze(
  profile: GazeProfile,
  expected: GazePoint,
  observed: GazePoint,
  options: GazeLearningOptions,
  practice: boolean,
): GazeProfile | null {
  if (!options.enabled) return null;
  if ([expected.x, expected.y, observed.x, observed.y].some((value) => value < 0 || value > 1)) {
    return null;
  }
  const delta = { x: expected.x - observed.x, y: expected.y - observed.y };
  const error = Math.hypot(delta.x, delta.y);
  const gain = practice ? options.practiceGain : options.buttonGain;
  if (!Number.isFinite(error) || error > options.maxError || gain <= 0) return null;
  const weights = offsetWeights(observed);
  const offsets = profile.offsets.map(({ x, y }, index) => {
    const weight = gain * weights[index]!;
    const next = { x: x + weight * delta.x, y: y + weight * delta.y };
    const length = Math.hypot(next.x, next.y);
    const limit = length > options.maxOffset ? options.maxOffset / length : 1;
    return { x: next.x * limit, y: next.y * limit };
  });
  return { ...profile, offsets, confirmations: profile.confirmations + 1 };
}
