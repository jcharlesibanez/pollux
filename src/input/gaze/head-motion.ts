import type { FaceCameraPose, GazePoint } from "../../core/gaze-provider";
import { projectGaze, regressGaze, type GazeCoefficients } from "./gaze-regression";
import { median } from "./point-samples";

export interface HeadPosition {
  head: GazePoint;
  pose?: FaceCameraPose;
}

export interface HeadFixation extends HeadPosition {
  direction: GazePoint;
}

export interface HeadMotionFit extends GazeCoefficients {
  center: HeadPosition;
  limits: number[];
}

export const headMotionFeatureCount = 6;

export function medianHeadPosition(samples: readonly HeadPosition[]): HeadPosition | undefined {
  if (samples.length === 0) return undefined;
  const poses = samples.flatMap(({ pose }) =>
    pose && pose.depth > 0 && Object.values(pose).every(Number.isFinite) ? [pose] : [],
  );
  const component = (key: keyof FaceCameraPose) => median(poses.map((pose) => pose[key]));
  return {
    head: {
      x: median(samples.map(({ head }) => head.x)),
      y: median(samples.map(({ head }) => head.y)),
    },
    ...(poses.length > samples.length / 2 && {
      pose: {
        x: component("x"),
        y: component("y"),
        depth: component("depth"),
        roll: component("roll"),
      },
    }),
  };
}

function headTerms(center: HeadPosition, current: HeadPosition): number[] {
  const from = center.pose;
  const to = current.pose;
  const position =
    from && to && from.depth > 0 && to.depth > 0
      ? [
          (to.x - from.x) / from.depth,
          (to.y - from.y) / from.depth,
          (to.depth - from.depth) / from.depth,
          to.roll - from.roll,
        ]
      : [0, 0, 0, 0];
  return [current.head.x - center.head.x, current.head.y - center.head.y, ...position];
}

export function correctHeadMotion(
  fit: HeadMotionFit | undefined,
  direction: GazePoint,
  position: HeadPosition | undefined,
): GazePoint {
  if (!fit || !position) return direction;
  const terms = headTerms(fit.center, position);
  if (!terms.every(Number.isFinite)) return direction;
  // Limit the learned correction to the amount of movement covered by calibration.
  const bounded = terms.map((value, i) =>
    Math.max(-fit.limits[i]!, Math.min(fit.limits[i]!, value)),
  );
  const delta = projectGaze(fit, bounded);
  return { x: direction.x + delta.x, y: direction.y + delta.y };
}

export function fitHeadMotion(
  neutral: HeadFixation,
  moving: readonly HeadFixation[],
  strength: number,
): HeadMotionFit | undefined {
  if (moving.length < 3) return undefined;
  const { direction, ...center } = neutral;
  const rows = moving.map((position) => ({
    terms: headTerms(center, position),
    target: { x: direction.x - position.direction.x, y: direction.y - position.direction.y },
  }));
  const penalty = Array<number>(headMotionFeatureCount).fill(strength);
  const originalError = rows.reduce((sum, { target }) => sum + target.x ** 2 + target.y ** 2, 0);
  const correctedError = rows.reduce((sum, { terms, target }, i) => {
    const coefficients = regressGaze(
      rows.filter((_, j) => j !== i),
      penalty,
    );
    if (!coefficients) return Infinity;
    const correction = projectGaze(coefficients, terms);
    return sum + (target.x - correction.x) ** 2 + (target.y - correction.y) ** 2;
  }, 0);
  // The center stays in the same place throughout the sweep. A useful correction
  // must reduce its drift even on time windows that were left out of training.
  if (!(correctedError < originalError)) return undefined;
  const coefficients = regressGaze(rows, penalty);
  if (!coefficients) return undefined;
  const limits = penalty.map((_, i) => Math.max(...rows.map(({ terms }) => Math.abs(terms[i]!))));
  return { ...coefficients, center, limits };
}
