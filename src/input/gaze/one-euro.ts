import type { GazePoint } from "../../core/gaze-provider";

export interface OneEuroOptions {
  minCutoffHz: number;
  beta: number;
  derivativeCutoffHz: number;
}

function alpha(cutoffHz: number, seconds: number): number {
  const ratio = 2 * Math.PI * cutoffHz * seconds;
  return ratio / (1 + ratio);
}

function interpolate(from: number, to: number, weight: number): number {
  return from + (to - from) * weight;
}

export function createOneEuroFilter({ minCutoffHz, beta, derivativeCutoffHz }: OneEuroOptions) {
  let previous: { sample: GazePoint; filtered: GazePoint; speed: number; t: number } | null = null;

  return {
    update(sample: GazePoint, t: number, resume = false): GazePoint {
      if (!previous) {
        previous = { sample, filtered: sample, speed: 0, t };
        return sample;
      }
      if (t <= previous.t) return previous.filtered;
      if (resume) {
        // Keep the last position and restart the velocity estimate after a tracking pause.
        previous = { sample, filtered: previous.filtered, speed: 0, t };
        return previous.filtered;
      }

      const seconds = (t - previous.t) / 1000;
      const measuredSpeed = Math.hypot(sample.x - previous.sample.x, sample.y - previous.sample.y);
      const speed = interpolate(
        previous.speed,
        measuredSpeed / seconds,
        alpha(derivativeCutoffHz, seconds),
      );
      // Use a shared cutoff so fast diagonal movements don't bend toward one axis.
      const weight = alpha(minCutoffHz + beta * speed, seconds);
      const filtered = {
        x: interpolate(previous.filtered.x, sample.x, weight),
        y: interpolate(previous.filtered.y, sample.y, weight),
      };
      previous = { sample, filtered, speed, t };
      return filtered;
    },
    reset(): void {
      previous = null;
    },
  };
}
