import type { EyeRay, EyeRays, GazePoint } from "../../core/gaze-provider";
import { projectGaze, regressGaze, type GazeCoefficients } from "./gaze-regression";
import { median } from "./point-samples";

interface EyePlaneFit extends GazeCoefficients {
  reference: GazePoint;
  depth: number;
}

export interface ScreenPlaneFit {
  left: EyePlaneFit;
  right: EyePlaneFit;
  maxDisagreement: number;
}

interface ScreenFixation {
  target: GazePoint;
  rays: EyeRays;
}

export const eyePlaneTermCount = 4;

function average(a: GazePoint, b: GazePoint): GazePoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Intersection with a camera-facing plane through the camera origin. */
function intersection({ origin, slope }: EyeRay): GazePoint {
  return { x: origin.x + origin.depth * slope.x, y: origin.y + origin.depth * slope.y };
}

function terms(ray: EyeRay, { reference, depth }: Pick<EyePlaneFit, "reference" | "depth">) {
  const point = intersection(ray);
  return [
    1,
    (point.x - reference.x) / depth,
    (point.y - reference.y) / depth,
    ray.origin.depth / depth - 1,
  ];
}

export function medianEyeRays(samples: readonly EyeRays[]): EyeRays {
  function summarize(eye: keyof EyeRays): EyeRay {
    const reading = (part: "origin" | "slope", axis: "x" | "y") =>
      median(samples.map((sample) => sample[eye][part][axis]));
    return {
      origin: {
        x: reading("origin", "x"),
        y: reading("origin", "y"),
        depth: median(samples.map((sample) => sample[eye].origin.depth)),
      },
      slope: { x: reading("slope", "x"), y: reading("slope", "y") },
    };
  }
  return { left: summarize("left"), right: summarize("right") };
}

export function projectScreenPlane(
  fit: ScreenPlaneFit,
  rays: EyeRays | undefined,
): GazePoint | null {
  if (!rays || rays.left.origin.depth <= 0 || rays.right.origin.depth <= 0) return null;
  const left = projectGaze(fit.left, terms(rays.left, fit.left));
  const right = projectGaze(fit.right, terms(rays.right, fit.right));
  const disagreement = Math.hypot(left.x - right.x, left.y - right.y);
  return disagreement <= fit.maxDisagreement ? average(left, right) : null;
}

export function fitScreenPlane(
  fixations: readonly ScreenFixation[],
  minDepthSpan: number,
  depthPenalty: number,
  maxError: number,
): { screenPlane: ScreenPlaneFit; fitError: number } | null {
  const neutral = fixations[0];
  if (!neutral || fixations.length < eyePlaneTermCount) return null;
  const depths = fixations.map(
    ({ rays }) => (rays.left.origin.depth + rays.right.origin.depth) / 2,
  );
  // Near and far samples distinguish a geometric fit from an arbitrary 2D regression.
  if (Math.max(...depths) - Math.min(...depths) < minDepthSpan * depths[0]!) return null;

  function fitEye(eye: keyof EyeRays, base: EyeRay): EyePlaneFit | null {
    const anchor = { reference: intersection(base), depth: base.origin.depth };
    const rows = fixations.map(({ target, rays }) => ({ target, terms: terms(rays[eye], anchor) }));
    // The depth term compensates for each eye's bias between optical and visual axes.
    const coefficients = regressGaze(rows, [0, 0, 0, depthPenalty]);
    return coefficients ? { ...anchor, ...coefficients } : null;
  }
  const left = fitEye("left", neutral.rays.left);
  const right = fitEye("right", neutral.rays.right);
  if (!left || !right) return null;
  const screenPlane = { left, right, maxDisagreement: maxError };
  const squaredError = fixations.reduce((sum, { target, rays }) => {
    const point = projectScreenPlane(screenPlane, rays);
    return point ? sum + (point.x - target.x) ** 2 + (point.y - target.y) ** 2 : Infinity;
  }, 0);
  const fitError = Math.sqrt(squaredError / fixations.length);
  return fitError <= maxError ? { screenPlane, fitError } : null;
}
