import type { GazePoint } from "../../core/gaze-provider";

export function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  const upper = values[middle] ?? 0;
  return (upper + (values[Math.ceil(values.length / 2) - 1] ?? upper)) / 2;
}

export function stablePoint(samples: readonly GazePoint[], maxJitter: number): GazePoint | null {
  if (samples.length === 0) return null;
  const point = { x: median(samples.map(({ x }) => x)), y: median(samples.map(({ y }) => y)) };
  const jitter = median(samples.map(({ x, y }) => Math.hypot(x - point.x, y - point.y)));
  return jitter <= maxJitter ? point : null;
}
