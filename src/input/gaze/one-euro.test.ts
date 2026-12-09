import { describe, expect, it } from "vitest";
import { createOneEuroFilter } from "./one-euro";

const options = { minCutoffHz: 1, beta: 1, derivativeCutoffHz: 1 };

describe("One Euro gaze filter", () => {
  it("smooths jitter and follows a fast movement more quickly", () => {
    const slow = createOneEuroFilter(options);
    const fast = createOneEuroFilter(options);
    const origin = { x: 0, y: 0 };
    slow.update(origin, 0);
    fast.update(origin, 0);

    const jitter = slow.update({ x: 0.01, y: 0 }, 20);
    expect(jitter.x).toBeGreaterThan(0);
    expect(jitter.x).toBeLessThan(0.005);

    const movement = fast.update({ x: 0.8, y: 0.4 }, 20);
    expect(movement.x / 0.8).toBeGreaterThan(jitter.x / 0.01);
    expect(movement.x / movement.y).toBeCloseTo(2);
  });

  it("ignores duplicate or older timestamps, then starts fresh after reset", () => {
    const filter = createOneEuroFilter(options);
    const start = { x: 0.1, y: 0.2 };
    const end = { x: 0.8, y: 0.9 };
    expect(filter.update(start, 30)).toEqual(start);
    expect(filter.update(end, 30)).toEqual(start);
    expect(filter.update(end, 29)).toEqual(start);
    filter.reset();
    expect(filter.update(end, 40)).toEqual(end);
  });
});
