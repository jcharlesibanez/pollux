import { describe, expect, it } from "vitest";
import type { EyeRay, FaceObservation, GazePoint } from "../../core/gaze-provider";
import {
  createCalibration,
  mapCalibration,
  type CalibrationSession,
  type CalibrationTarget,
} from "./calibration";

const options = {
  inset: 0.15,
  settleMs: 100,
  sampleMs: 100,
  minSamples: 3,
  maxGapMs: 90,
  minSpread: 0.01,
  maxFitError: 0.08,
  maxJitter: 0.014,
  curvePenalty: 0.4,
  eyePenalty: 0.2,
  motionSampleMs: 0,
  motionPenalty: 0.005,
  minDepthSpan: 0.06,
};

function collect(
  session: CalibrationSession,
  fromTarget: (target: CalibrationTarget) => GazePoint,
  observation?: (target: CalibrationTarget) => FaceObservation,
) {
  let t = 0;
  let result;
  const total = session.target?.total ?? 0;
  for (let i = 0; i < total; i++) {
    const target = session.target;
    if (!target) throw new Error("Expected a calibration target.");
    expect(target.number).toBe(i + 1);
    const direction = fromTarget(target);
    const face = observation?.(target);
    // Initial frames look at the wrong place. One noisy frame in the sampling window
    // should also have no effect on the median.
    session.sample({ x: 1, y: 1 }, t);
    session.sample({ x: 1, y: 1 }, t + 50);
    session.sample(direction, t + 100, face);
    session.sample({ x: -1, y: -1 }, t + 150, face);
    result = session.sample(direction, t + 200, face);
    if (result === null) return result;
    t += 250;
  }
  return result;
}

describe("gaze calibration", () => {
  it("maps nine measured directions to viewport points with mirrored and coupled axes", () => {
    const session = createCalibration(options);
    const toCamera = ({ x, y }: GazePoint): GazePoint => ({
      x: 0.15 - x * 0.21 + y * 0.04,
      y: -0.15 + x * 0.05 + y * 0.18,
    });
    const calibrated = collect(session, toCamera);
    expect(session.target).toBeNull();
    if (!calibrated) throw new Error("Expected a fitted gaze map.");
    expect(calibrated.fitError).toBeCloseTo(0);
    expect(calibrated.horizontal).toHaveLength(3);
    const result = mapCalibration(calibrated, toCamera({ x: 0.32, y: 0.77 }));
    expect(result.x).toBeCloseTo(0.32);
    expect(result.y).toBeCloseTo(0.77);
  });

  it("uses a curved map when it improves predictions between calibration targets", () => {
    const distorted = ({ x, y }: GazePoint) => ({ x: x - 0.5 + 0.7 * (y - 0.5) ** 2, y: y - 0.5 });
    const linear = collect(createCalibration({ ...options, curvePenalty: 0 }), distorted);
    const curved = collect(createCalibration(options), distorted);
    if (!linear || !curved) throw new Error("Expected fitted calibration maps.");
    const target = { x: 0.61, y: 0.39 };
    const direction = distorted(target);
    expect(curved.horizontal).toHaveLength(6);
    expect(Math.abs(mapCalibration(curved, direction).x - target.x)).toBeLessThan(
      Math.abs(mapCalibration(linear, direction).x - target.x),
    );
  });

  it("waits for a steady fixation and anchors compensation to the sampled center pose", () => {
    const session = createCalibration({ ...options, settleMs: 0 });
    const neutral = { x: 0, y: 0 };
    const pose = { x: 0, y: 0, depth: 50, roll: 0 };
    const face = { eyes: neutral, head: neutral, cameraPose: pose, blendshapes: {} };
    session.sample({ x: -0.1, y: 0 }, 0, { ...face, cameraPose: { ...pose, x: -15 } });
    session.sample({ x: 0.1, y: 0 }, 50);
    session.sample(neutral, 100, face);
    expect(session.steady).toBe(false);
    expect(session.target?.number).toBe(1);
    session.sample(neutral, 150, face);
    session.sample(neutral, 200, face);
    expect(session.target?.number).toBe(2);
    expect(session.reference).toEqual({ direction: neutral, pose });
  });

  it("does not advance while the face is absent or from samples separated by a long gap", () => {
    const session = createCalibration(options);
    const direction = { x: 0, y: 0 };
    for (const t of [0, 50, 100, 150]) session.sample(direction, t);
    session.sample(null, 200);
    expect(session.target?.number).toBe(1);
    session.sample(direction, 300);
    expect(session.target?.number).toBe(1);
    for (const t of [350, 400, 450, 500]) session.sample(direction, t);
    expect(session.target?.number).toBe(2);
  });

  it("rejects samples that lack independent movement along both axes", () => {
    const session = createCalibration(options);
    expect(collect(session, ({ x, y }) => ({ x: x + y, y: (x + y) / 2 }))).toBeNull();
  });

  it("rejects a poor fit even if all targets had usable observations", () => {
    const session = createCalibration(options);
    expect(collect(session, ({ x, y }) => ({ x, y: x < 0.5 ? 1 - y : y }))).toBeNull();
  });

  it("retries a missed verification dot and refuses to save an unchecked fit", () => {
    const session = createCalibration({ ...options, settleMs: 0 });
    let t = 0;
    const hold = (direction: GazePoint) => {
      session.sample(direction, t);
      session.sample(direction, t + 50);
      const fit = session.sample(direction, t + 100);
      t += 150;
      return fit;
    };
    while (session.target?.phase === "fit") expect(hold(session.target)).toBeUndefined();
    const check = session.target;
    expect(check?.phase).toBe("verify");
    expect(hold({ x: 0.5, y: 0.5 })).toBeUndefined();
    expect(session.target).toBe(check);
    expect(session.retrying).toBe(true);
    expect(hold({ x: 0.5, y: 0.5 })).toBeNull();
  });

  it("uses separate eyelid measurements to recover biased vertical gaze", () => {
    function observe({ x, y }: GazePoint): FaceObservation {
      const bias = 0.045 * Math.sin(x * 11 + y * 5);
      const eyes = { x: (x - 0.5) * 0.3, y: (y - 0.5) * 0.23 + bias };
      const lids = { center: bias, opening: 0.2 };
      return {
        eyes,
        eyeOffsets: { left: eyes, right: eyes },
        eyeLids: { left: lids, right: lids },
        head: { x: 0, y: 0 },
        blendshapes: {},
      };
    }
    const session = createCalibration({ ...options, maxFitError: 0.06, curvePenalty: 0 });
    const fit = collect(session, (target) => observe(target).eyes, observe);
    if (!fit?.eyeMap) throw new Error("Expected the eyelid measurements to improve the map.");
    const aim = { x: 0.62, y: 0.35 };
    const face = observe(aim);
    const baseline = mapCalibration(fit, face.eyes);
    const refined = mapCalibration(fit, face.eyes, face);
    expect(Math.abs(refined.y - aim.y)).toBeLessThan(Math.abs(baseline.y - aim.y) / 2);
    expect(fit.validationError?.y).toBeLessThan(0.05);
  });

  it("learns a head-motion correction at the center and checks it elsewhere on screen", () => {
    const session = createCalibration({ ...options, settleMs: 0, motionSampleMs: 600 });
    const poses = [
      { x: 0.22, y: 0 },
      { x: -0.22, y: 0 },
      { x: 0, y: 0.2 },
      { x: 0, y: -0.2 },
      { x: 0.18, y: 0.17 },
      { x: -0.18, y: -0.17 },
    ];
    const neutral = { x: 0, y: 0 };
    const moved = { x: 0.12, y: -0.14 };
    function observe({ x, y }: GazePoint, head: GazePoint): FaceObservation {
      return {
        eyes: { x: (x - 0.5) * 0.3 + head.x * 0.24, y: (y - 0.5) * 0.24 + head.y * 0.21 },
        head,
        blendshapes: {},
      };
    }
    let t = 0;
    let result;
    const frames = session.target!.total;
    for (let n = 0; n < frames; n++) {
      const aim = session.target!;
      const duration = aim.phase === "motion" ? 600 : 100;
      for (let ms = 0; ms <= duration; ms += 25) {
        const head =
          aim.phase === "motion"
            ? poses[Math.min(5, Math.floor(ms / 100))]!
            : aim.phase === "verify"
              ? moved
              : neutral;
        const face = observe(aim, head);
        result = session.sample(face.eyes, t, face);
        t += 25;
      }
    }
    if (!result?.motion) throw new Error("Expected a head-motion fit to pass verification.");
    const aim = { x: 0.58, y: 0.4 };
    const face = observe(aim, { x: -0.1, y: 0.13 });
    const baseline = mapCalibration(result, face.eyes);
    const corrected = mapCalibration(result, face.eyes, face);
    const error = (point: GazePoint) => Math.hypot(point.x - aim.x, point.y - aim.y);
    expect(error(corrected)).toBeLessThan(error(baseline) / 4);
    expect(result.validationError?.x).toBeLessThan(0.03);
  });

  it("uses 3D projection when it verifies more accurately at a different distance", () => {
    const session = createCalibration({ ...options, settleMs: 0, motionSampleMs: 600 });
    function observe(aim: GazePoint, depth: number, shift: number): FaceObservation {
      const screen = { x: 32 * (aim.x - 0.5) + 3, y: 20 * (aim.y - 0.5) + 7 };
      const ray = (x: number, bias: GazePoint): EyeRay => ({
        origin: { x: shift + x, y: 3, depth },
        slope: {
          x: (screen.x - shift - x) / depth + bias.x,
          y: (screen.y - 3) / depth + bias.y,
        },
      });
      return {
        eyes: { x: ((aim.x - 0.5) * 18) / depth, y: ((aim.y - 0.5) * 14) / depth },
        head: { x: 0, y: 0 },
        blendshapes: {},
        eyeRays: { left: ray(3.2, { x: 0.02, y: -0.01 }), right: ray(-3.2, { x: -0.01, y: 0.03 }) },
      };
    }
    const depths = [51, 47, 54, 63, 69, 73];
    let t = 0;
    let fit;
    const total = session.target!.total;
    for (let dot = 0; dot < total; dot++) {
      const aim = session.target!;
      const moving = aim.phase === "motion";
      const verifying = aim.phase === "verify";
      for (let ms = 0; ms <= (moving ? 600 : 100); ms += 25) {
        const depth = moving
          ? depths[Math.min(depths.length - 1, Math.floor(ms / 100))]!
          : verifying
            ? 49
            : 60;
        const face = observe(aim, depth, verifying ? 4 : 0);
        fit = session.sample(face.eyes, t, face);
        t += 25;
      }
    }
    if (!fit?.screenPlane) throw new Error("Expected the 3D projection to win verification.");
    const target = { x: 0.32, y: 0.61 };
    const nearer = observe(target, 47, 7);
    const farther = observe(target, 71, -6);
    for (const face of [nearer, farther]) {
      const gaze = mapCalibration(fit, face.eyes, face);
      expect(Math.hypot(gaze.x - target.x, gaze.y - target.y)).toBeLessThan(0.015);
    }

    const eyes = nearer.eyeRays!;
    const badRay = { ...eyes.left, slope: { x: 1, y: 1 } };
    const fallback = mapCalibration(fit, nearer.eyes);
    expect(
      mapCalibration(fit, nearer.eyes, { ...nearer, eyeRays: { ...eyes, left: badRay } }),
    ).toEqual(fallback);
  });
});
