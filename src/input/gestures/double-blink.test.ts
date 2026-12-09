import { describe, expect, it } from "vitest";
import { createDoubleBlink } from "./double-blink";

function harness() {
  const detector = createDoubleBlink({
    openThreshold: 0.35,
    closeThreshold: 0.65,
    cooldownMs: 900,
    minClosedMs: 50,
    maxBlinkMs: 240,
    maxOpenMs: 450,
  });
  function eyes(t: number, left: number, right = left): boolean {
    return detector.frame({
      face: {
        eyes: { x: 0, y: 0 },
        head: { x: 0, y: 0 },
        blendshapes: { eyeBlinkLeft: left, eyeBlinkRight: right },
      },
      t,
    });
  }
  return { detector, eyes };
}

describe("double blink", () => {
  it("recognizes two blinks with one fully closed frame each at a 30 fps cadence", () => {
    const { detector, eyes } = harness();
    eyes(0, 0.05);
    expect(eyes(33, 0.47, 0.5)).toBe(false);
    expect(detector.locksTarget).toBe(true);
    expect(eyes(66, 0.87, 0.82)).toBe(false);
    expect(eyes(99, 0.18, 0.21)).toBe(false);
    expect(detector.state).toBe("between blinks");
    eyes(132, 0.06);
    eyes(165, 0.52, 0.45);
    eyes(198, 0.92, 0.84);
    expect(eyes(231, 0.23, 0.19)).toBe(true);
  });

  it("locks at closure onset, waits for the second reopening, and enforces cooldown", () => {
    const { detector, eyes } = harness();
    eyes(0, 0);
    expect(eyes(30, 0.5, 0)).toBe(false);
    expect(detector.locksTarget).toBe(true);
    eyes(60, 0.9);
    expect(eyes(120, 0)).toBe(false);
    expect(detector.locksTarget).toBe(true);
    expect(eyes(220, 0.9)).toBe(false);
    expect(eyes(300, 0)).toBe(true);
    expect(detector.locksTarget).toBe(true);
    eyes(350, 0.9);
    expect(detector.locksTarget).toBe(false);
    expect(eyes(420, 0)).toBe(false);
    eyes(480, 0.9);
    expect(eyes(550, 0)).toBe(false);
  });

  it("clears partial pairs for winks, noise, long closures, timeout, and face loss", () => {
    const { detector, eyes } = harness();
    eyes(0, 0);
    eyes(30, 0.9, 0);
    expect(eyes(95, 0)).toBe(false);
    expect(detector.locksTarget).toBe(false);
    eyes(130, 0.9);
    expect(eyes(160, 0)).toBe(false);
    expect(detector.locksTarget).toBe(false);
    eyes(200, 0.9);
    expect(eyes(460, 0)).toBe(false);
    expect(detector.locksTarget).toBe(false);

    eyes(500, 0.9);
    expect(eyes(575, 0)).toBe(false);
    expect(detector.locksTarget).toBe(true);
    expect(eyes(1030, 0)).toBe(false);
    expect(detector.locksTarget).toBe(false);
    eyes(1070, 0.9);
    expect(eyes(1145, 0)).toBe(false);
    expect(detector.locksTarget).toBe(true);
    expect(detector.frame({ face: null, t: 1190 })).toBe(false);
    expect(detector.locksTarget).toBe(false);
    eyes(1240, 0.9);
    expect(eyes(1320, 0)).toBe(false);
  });
});
