import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import defaults from "../../../defaults/config.json";
import { createActionRegistry } from "../../core/actions";
import { createConfigStore } from "../../core/config";
import { createEventBus } from "../../core/event-bus";
import type { EventOfType } from "../../core/events";
import type { FaceObservation, GazePoint, GazeProvider } from "../../core/gaze-provider";
import type { GazeViewport } from "../../input/gaze/gaze-tracker";
import type { GazeProfile } from "../../input/gaze/gaze-profile";
import { registerDwellTargets } from "./dwell-targets";
import { registerGazeActions, type GazeRuntime } from "./gaze-actions";

function mockCapture(ready = Promise.resolve(), profileKey?: string) {
  let sink: Parameters<GazeProvider["start"]>[0] | undefined;
  const stop = vi.fn();
  const start: GazeProvider["start"] = (next) => {
    sink = next;
    return { ready, stop, profileKey };
  };
  return {
    provider: { start: vi.fn(start) },
    stop,
    frame: (face: FaceObservation | null) => sink?.frame({ face, t: performance.now() }),
    error: (error: Error) => sink?.error(error),
  };
}

function harness(viewport: () => GazeViewport = () => ({ width: 1000, height: 500 })) {
  const actions = createActionRegistry();
  const report = vi.fn();
  const bus = createEventBus({ onError: report });
  const config = createConfigStore(defaults, { onError: report });
  config.set("gaze.calibration.settle_ms", 30);
  config.set("gaze.calibration.sample_ms", 30);
  config.set("gaze.calibration.min_samples", 2);
  config.set("gaze.calibration.motion_sample_ms", 0);
  const hasFocus = vi.fn(() => true);
  const profiles = new Map<string, GazeProfile>();
  let foregroundChanged: (foreground: boolean) => void = () => undefined;
  const gaze = registerGazeActions(
    {
      actions,
      bus,
      clearError: vi.fn(),
      config,
      report,
      run: (action) => void actions.run(action).catch(report),
    },
    {
      now: () => performance.now(),
      viewport,
      hasFocus,
      watchForeground(listener) {
        foregroundChanged = listener;
        return () => (foregroundChanged = () => undefined);
      },
      screenKey: () => "test display",
      profiles: {
        read: (key) => profiles.get(key) ?? null,
        write: (key, fit) => {
          profiles.set(key, fit);
        },
      },
    },
  );
  const foreground = (value: boolean) => {
    hasFocus.mockReturnValue(value);
    foregroundChanged(value);
  };
  return { actions, bus, config, gaze, hasFocus, foreground, report, profiles };
}

function look({ x, y }: GazePoint, head: GazePoint, left = 0, right = 0): FaceObservation {
  const weight = defaults["gaze.head_pose_weight"];
  return {
    eyes: { x: 0.1 - 0.3 * x - weight * head.x, y: 0.2 * y - weight * head.y },
    head,
    blendshapes: { eyeBlinkLeft: left, eyeBlinkRight: right },
  };
}

function finishCalibration(
  gaze: GazeRuntime,
  capture: ReturnType<typeof mockCapture>,
  pose?: FaceObservation["cameraPose"],
): void {
  const initial = gaze.state.get().calibration;
  if (initial.status !== "calibrating") throw new Error("Expected calibration to start.");
  for (let index = 1; index <= initial.target.total; index++) {
    const calibration = gaze.state.get().calibration;
    if (calibration.status !== "calibrating") throw new Error("Expected calibration to continue.");
    expect(calibration.target.number).toBe(index);
    const face = look(calibration.target, { x: 0, y: 0 });
    if (pose) face.cameraPose = pose;
    for (let sample = 0; sample < 3; sample++) {
      vi.advanceTimersByTime(30);
      capture.frame(face);
    }
  }
}

describe("gaze actions and event bus", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts capture through calibration, applies head correction and clears a stale point", async () => {
    const { actions, bus, gaze } = harness();
    const capture = mockCapture();
    const points: EventOfType<"gaze">[] = [];
    bus.on("gaze", (point) => points.push(point));
    expect(gaze.state.get().camera).toBe("unavailable");
    gaze.providers.register("gaze", capture.provider);
    expect(gaze.state.get().camera).toBe("off");
    expect(capture.provider.start).not.toHaveBeenCalled();
    await actions.run("gaze.calibrate");
    expect(gaze.state.get().camera).toBe("on");

    finishCalibration(gaze, capture);

    expect(gaze.state.get().calibration.status).toBe("calibrated");
    expect(gaze.state.get().practice?.trials).toEqual({});
    await actions.run("gaze.practice.finish");
    expect(points).toHaveLength(0);
    vi.advanceTimersByTime(30);
    capture.frame(look({ x: 0.25, y: 0.7 }, { x: 0.2, y: -0.1 }));
    const point = points.at(-1);
    expect(point?.x).toBeCloseTo(250);
    expect(point?.y).toBeCloseTo(350);
    expect(point?.confidence).toBe(1);
    expect(point?.t).toBe(performance.now());
    vi.advanceTimersByTime(defaults["gaze.max_frame_gap_ms"]);
    expect(points.at(-1)).toEqual({
      type: "gaze",
      x: 0,
      y: 0,
      confidence: 0,
      t: performance.now(),
    });
    expect(gaze.diagnostics.get().face).toBeNull();
    await actions.run("gaze.stop");
    expect(capture.stop).toHaveBeenCalledOnce();
  });

  it("keeps a fitted screen point through head movement and window resizing", async () => {
    let size = { width: 1000, height: 500, left: 50, top: 20, scale: 1 };
    const { actions, bus, gaze } = harness(() => size);
    const capture = mockCapture();
    const point = vi.fn<(event: EventOfType<"gaze">) => void>();
    bus.on("gaze", point);
    gaze.providers.register("gaze", capture.provider);
    await actions.run("gaze.start");
    finishCalibration(gaze, capture, { x: 0, y: 0, depth: 50, roll: 0 });
    await actions.run("gaze.practice.finish");

    const weight = defaults["gaze.head_pose_weight"];
    const pose = { x: 10, y: -6, depth: 60, roll: 0 };
    const target = { x: 0.25, y: 0.7 };
    const head = { x: 0.2, y: -0.1 };
    const face = look(target, head);
    const { eyes: center } = look({ x: 0.5, y: 0.5 }, { x: 0, y: 0 });
    face.eyes = {
      x:
        center.x +
        (face.eyes.x + weight * head.x - center.x - (weight * pose.x) / 50) / 1.2 -
        weight * head.x,
      y:
        center.y +
        (face.eyes.y + weight * head.y - center.y - (weight * pose.y) / 50) / 1.2 -
        weight * head.y,
    };
    face.cameraPose = pose;
    const frame = () => {
      vi.advanceTimersByTime(33);
      capture.frame(face);
    };
    frame();
    expect(point.mock.lastCall?.[0].x).toBeCloseTo(250);
    expect(point.mock.lastCall?.[0].y).toBeCloseTo(350);

    size = { width: 800, height: 600, left: 100, top: 50, scale: 1 };
    frame();
    expect(point.mock.lastCall?.[0].confidence).toBe(0);
    frame();
    expect(gaze.state.get().calibration.status).toBe("calibrated");
    expect(point.mock.lastCall?.[0].x).toBeCloseTo(200);
    expect(point.mock.lastCall?.[0].y).toBeCloseTo(320);

    size = { ...size, scale: 2 };
    frame();
    expect(gaze.state.get().calibration.status).toBe("uncalibrated");
    await actions.run("gaze.stop");
  });

  it("keeps a fixation through a one-frame gaze spike and still follows a sustained move", async () => {
    const { actions, bus, gaze } = harness();
    const capture = mockCapture();
    const point = vi.fn<(event: EventOfType<"gaze">) => void>();
    bus.on("gaze", point);
    gaze.providers.register("gaze", capture.provider);
    await actions.run("gaze.start");
    finishCalibration(gaze, capture);
    await actions.run("gaze.practice.finish");

    const frame = (x: number) => {
      vi.advanceTimersByTime(33);
      capture.frame(look({ x, y: 0.5 }, { x: 0, y: 0 }));
    };
    for (const x of [0.25, 0.25, 0.25, 0.9, 0.25]) {
      frame(x);
      expect(point.mock.lastCall?.[0].x).toBeCloseTo(250);
    }
    frame(0.9);
    frame(0.9);
    expect(point.mock.lastCall?.[0].x).toBeGreaterThan(250);
    await actions.run("gaze.stop");
  });

  it("arms scrolling only after calibration and toggles it with a sustained right wink", async () => {
    const { actions, bus, gaze, hasFocus } = harness();
    const capture = mockCapture();
    const activations: boolean[] = [];
    bus.on("clutch", ({ active }) => activations.push(active));
    gaze.providers.register("gaze", capture.provider);
    await actions.run("gaze.start");
    await actions.run("gaze.clutch.toggle");
    expect(gaze.state.get().clutchActive).toBe(false);
    expect(activations).toEqual([]);
    finishCalibration(gaze, capture);
    await actions.run("gaze.practice.finish");

    function face(right: number, ms = 100): void {
      vi.advanceTimersByTime(ms);
      capture.frame(look({ x: 0.5, y: 0.5 }, { x: 0, y: 0 }, 0, right));
    }

    function wink(): void {
      for (let time = 0; time < defaults["gestures.eye_hold.hold_ms"]; time += 100) face(0.9);
      face(0);
    }

    face(0.9);
    face(0);
    expect(activations).toEqual([]);
    wink();
    expect(gaze.state.get().clutchActive).toBe(true);
    wink();
    expect(activations).toEqual([true]);

    vi.advanceTimersByTime(defaults["gestures.eye_hold.cooldown_ms"]);
    wink();
    expect(gaze.state.get().clutchActive).toBe(false);
    expect(activations).toEqual([true, false]);

    hasFocus.mockReturnValue(false);
    await actions.run("gaze.clutch.toggle");
    expect(gaze.state.get().clutchActive).toBe(false);
    hasFocus.mockReturnValue(true);
    await actions.run("gaze.clutch.toggle");
    await actions.run("gaze.calibrate");
    expect(gaze.state.get().clutchActive).toBe(false);
    expect(gaze.state.get().practice).not.toBeNull();
    await actions.run("gaze.practice.finish");
    expect(gaze.state.get().calibration.status).toBe("calibrated");
    expect(gaze.state.get().clutchActive).toBe(false);
    await actions.run("gaze.clutch.toggle");
    await actions.run("gaze.stop");
    expect(gaze.state.get().clutchActive).toBe(false);
    expect(activations).toEqual([true, false, true, false, true, false]);
  });

  it("uses a long blink to calibrate and a sustained wink to stop capture", async () => {
    const { actions, bus, gaze } = harness();
    const capture = mockCapture();
    const gesture = vi.fn();
    bus.on("gesture", gesture);
    gaze.providers.register("gaze", capture.provider);
    await actions.run("gaze.start");

    function face(left: number, right: number, ms = 100): void {
      vi.advanceTimersByTime(ms);
      capture.frame(look({ x: 0.5, y: 0.5 }, { x: 0, y: 0 }, left, right));
    }

    face(0.9, 0.9);
    face(0, 0);
    expect(gesture).not.toHaveBeenCalled();

    for (let time = 0; time < defaults["gestures.eye_hold.hold_ms"]; time += 100) face(0.9, 0.9);
    face(0, 0);
    expect(gesture).toHaveBeenLastCalledWith({
      type: "gesture",
      name: "long_blink",
      t: performance.now(),
    });
    expect(gaze.state.get().calibration.status).toBe("uncalibrated");

    for (let time = 0; time < defaults["gestures.eye_hold.hold_ms"]; time += 100) face(0.9, 0);
    face(0, 0);
    expect(gesture).toHaveBeenLastCalledWith({
      type: "gesture",
      name: "wink_left",
      t: performance.now(),
    });
    expect(gaze.state.get().camera).toBe("off");
    expect(capture.stop).toHaveBeenCalledOnce();
  });

  it("accepts longer blinks and keeps gaze held until the eyes have settled", async () => {
    const { actions, bus, config, gaze, report } = harness();
    const capture = mockCapture();
    const highlight = vi.fn();
    const open = vi.fn();
    const dwells = vi.fn();
    const points = vi.fn<(event: EventOfType<"gaze">) => void>();
    bus.on("dwell", dwells);
    bus.on("gaze", points);
    actions.register("explorer.open", open);
    config.set("gestures.dwell_ms", 120);
    gaze.providers.register("gaze", capture.provider);
    const explorer = registerDwellTargets(
      { bus, config, gaze },
      {
        targetAt: (x) => (x < 500 ? "first" : "second"),
        highlight,
        available: () => true,
        confirm: (targetId) =>
          void actions.run(config.get("gestures.double_blink.action"), { targetId }).catch(report),
      },
    );
    await actions.run("gaze.start");
    finishCalibration(gaze, capture);
    await actions.run("gaze.practice.finish");

    function face(x: number, left = 0, right = left, elapsed = 60): void {
      vi.advanceTimersByTime(elapsed);
      capture.frame(look({ x, y: 0.5 }, { x: 0, y: 0 }, left, right));
    }

    for (let sample = 0; sample < 3; sample++) face(0.2);
    expect(dwells).toHaveBeenCalledOnce();
    expect(highlight).toHaveBeenLastCalledWith("first");
    expect(open).not.toHaveBeenCalled();
    const before = points.mock.lastCall?.[0];
    expect(before?.x).toBeCloseTo(200);
    points.mockClear();

    face(0.8, 0.5, 0);
    expect(gaze.diagnostics.get().targetLocked).toBe(true);
    for (let i = 0; i < 3; i++) face(0.8, 0.9, 0.9, 100);
    face(0.8, 0, 0, 100);
    for (let i = 0; i < 2; i++) face(0.8, 0, 0, 200);
    expect(highlight).toHaveBeenLastCalledWith("first");
    expect(points).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    for (let i = 0; i < 4; i++) face(0.8, 0.9, 0.9, 100);
    face(0.8, 0, 0, 100);
    expect(open).toHaveBeenCalledExactlyOnceWith({ args: { targetId: "first" } });
    expect(highlight).toHaveBeenLastCalledWith(null);
    expect(points).not.toHaveBeenCalled();

    const settleMs = defaults["gaze.blink_settle_ms"];
    face(0.8, 0, 0, settleMs - 1);
    expect(gaze.diagnostics.get()).toMatchObject({ gazePaused: true, targetLocked: false });
    expect(points).not.toHaveBeenCalled();
    face(0.8, 0, 0, 1);
    expect(points).toHaveBeenCalledExactlyOnceWith({ ...before, t: performance.now() });
    face(0.8);
    const resumed = points.mock.lastCall?.[0];
    expect(resumed?.x).toBeGreaterThan(200);
    expect(resumed?.x).toBeLessThan(800);

    // A blink during double-blink cooldown still holds the cursor, but can't confirm a target.
    face(0.1, 0.9);
    expect(gaze.diagnostics.get()).toMatchObject({ gazePaused: true, targetLocked: false });
    expect(points).toHaveBeenCalledTimes(2);
    face(0.1);
    expect(points).toHaveBeenCalledTimes(2);
    face(0.1, 0, 0, settleMs);
    expect(points.mock.lastCall?.[0]).toEqual({ ...resumed, t: performance.now() });
    expect(open).toHaveBeenCalledOnce();
    expect(report).not.toHaveBeenCalled();

    explorer.dispose();
    await actions.run("gaze.stop");
  });

  it("uses a personal double-blink cutoff to activate the held target", async () => {
    const { actions, bus, config, gaze } = harness();
    const capture = mockCapture();
    const confirm = vi.fn();
    const highlight = vi.fn();
    const gestures = vi.fn();
    bus.on("gesture", gestures);
    config.set("gestures.double_blink.close_threshold", 0.43);
    config.set("gestures.dwell_ms", 120);
    gaze.providers.register("gaze", capture.provider);
    const control = registerDwellTargets(
      { bus, config, gaze },
      {
        targetAt: (x) => (x < 500 ? "folder:start" : "other"),
        available: () => true,
        highlight,
        confirm,
      },
    );
    await actions.run("gaze.start");
    finishCalibration(gaze, capture);
    await actions.run("gaze.practice.finish");
    expect(gaze.state.get()).toMatchObject({
      doubleBlinkCloseThreshold: 0.43,
      eyeHold: { closeThreshold: defaults["gestures.eye_hold.close_threshold"] },
    });

    const frame = (x: number, left: number, right: number, elapsed = 33) => {
      vi.advanceTimersByTime(elapsed);
      capture.frame(look({ x, y: 0.5 }, { x: 0, y: 0 }, left, right));
    };
    for (let i = 0; i < 5; i++) frame(0.2, 0.1, 0.1);
    expect(highlight).toHaveBeenLastCalledWith("folder:start");
    frame(0.9, 0.44, 0.48);
    frame(0.9, 0.1, 0.1, 67);
    expect(gaze.diagnostics.get()).toMatchObject({ targetLocked: true });
    expect(confirm).not.toHaveBeenCalled();
    frame(0.9, 0.56, 0.57, 133);
    frame(0.9, 0.1, 0.1, 101);
    expect(confirm).toHaveBeenCalledExactlyOnceWith("folder:start", null);
    expect(gestures).toHaveBeenCalledExactlyOnceWith({
      type: "gesture",
      name: "double_blink",
      t: performance.now(),
    });
    control.dispose();
    await actions.run("gaze.stop");
  });

  it("keeps the highlighted folder through a missed camera observation during a quick double blink", async () => {
    const { actions, bus, gaze, config } = harness();
    const capture = mockCapture();
    const activate = vi.fn();
    const point = vi.fn();
    bus.on("gaze", point);
    config.set("gestures.dwell_ms", 120);
    gaze.providers.register("gaze", capture.provider);
    const target = registerDwellTargets(
      { bus, config, gaze },
      {
        targetAt: (x) => (x < 500 ? "folder:start" : "other"),
        highlight: vi.fn(),
        available: () => true,
        confirm: activate,
      },
    );
    await actions.run("gaze.start");
    finishCalibration(gaze, capture);
    await actions.run("gaze.practice.finish");
    const frame = (x: number, blink: number) => {
      vi.advanceTimersByTime(33);
      capture.frame(look({ x, y: 0.5 }, { x: 0, y: 0 }, blink, blink));
    };
    for (let i = 0; i < 5; i++) frame(0.2, 0.1);
    point.mockClear();
    frame(0.9, 0.5);
    frame(0.9, 0.9);
    expect(gaze.diagnostics.get()).toMatchObject({
      targetLocked: true,
      detectors: { double_blink: "first blink" },
    });
    vi.advanceTimersByTime(33);
    capture.frame(null);
    expect(gaze.diagnostics.get()).toMatchObject({ face: null, targetLocked: true });
    frame(0.9, 0.15);
    expect(gaze.diagnostics.get().detectors.double_blink).toBe("between blinks");
    frame(0.9, 0.05);
    frame(0.9, 0.51);
    frame(0.9, 0.9);
    frame(0.9, 0.14);

    expect(point).not.toHaveBeenCalled();
    expect(activate).toHaveBeenCalledExactlyOnceWith("folder:start", null);

    vi.advanceTimersByTime(defaults["gestures.eye_hold.cooldown_ms"]);
    for (let i = 0; i < 5; i++) frame(0.2, 0.1);
    frame(0.9, 0.5);
    frame(0.9, 0.9);
    frame(0.9, 0.15);
    expect(gaze.diagnostics.get().targetLocked).toBe(true);
    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(80);
      capture.frame(null);
    }
    expect(gaze.diagnostics.get().targetLocked).toBe(false);
    expect(point.mock.lastCall?.[0]).toMatchObject({ confidence: 0 });
    frame(0.9, 0.5);
    frame(0.9, 0.9);
    frame(0.9, 0.15);
    expect(activate).toHaveBeenCalledOnce();
    target.dispose();
    await actions.run("gaze.stop");
  });

  it("recovers the fit after a window switch and discards the old blink and dwell", async () => {
    const { actions, bus, config, foreground, gaze } = harness();
    const capture = mockCapture();
    const points = vi.fn<(event: EventOfType<"gaze">) => void>();
    const confirm = vi.fn();
    const highlight = vi.fn();
    bus.on("gaze", points);
    config.set("gestures.dwell_ms", 120);
    gaze.providers.register("gaze", capture.provider);
    const control = registerDwellTargets(
      { bus, config, gaze },
      { targetAt: () => "folder:start", highlight, available: () => true, confirm },
    );
    await actions.run("gaze.start");
    finishCalibration(gaze, capture);
    await actions.run("gaze.practice.finish");
    const frame = (blink = 0) => {
      vi.advanceTimersByTime(60);
      capture.frame(look({ x: 0.4, y: 0.6 }, { x: 0, y: 0 }, blink, blink));
    };
    for (let index = 0; index < 4; index++) frame();
    expect(highlight).toHaveBeenLastCalledWith("folder:start");
    frame(0.9);
    frame();
    expect(gaze.diagnostics.get().targetLocked).toBe(true);
    foreground(false);
    expect(highlight).toHaveBeenLastCalledWith(null);
    expect(points.mock.lastCall?.[0].confidence).toBe(0);
    frame(0.9);
    frame();
    expect(confirm).not.toHaveBeenCalled();
    expect(points.mock.lastCall?.[0].confidence).toBe(0);
    vi.advanceTimersByTime(1000);
    foreground(true);
    frame();
    expect(gaze.state.get().calibration.status).toBe("calibrated");
    expect(capture.provider.start).toHaveBeenCalledOnce();
    expect(points.mock.lastCall?.[0]).toMatchObject({ confidence: 1 });
    frame(0.9);
    frame();
    expect(confirm).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1500);
    for (let index = 0; index < 4; index++) frame();
    frame(0.9);
    frame();
    frame(0.9);
    frame();
    expect(confirm).toHaveBeenCalledExactlyOnceWith("folder:start", null);
    control.dispose();
    await actions.run("gaze.stop");
  });

  it("learns from practice and use, restores the local profile, and resets the corrections", async () => {
    const { actions, bus, config, gaze, profiles } = harness(() => ({
      width: 1000,
      height: 500,
      left: 0,
      top: 0,
      scale: 1,
    }));
    const capture = mockCapture(Promise.resolve(), "test camera");
    const applied = vi.fn<(point: GazePoint | null) => void>();
    const ordinary = vi.fn();
    const points = vi.fn<(event: EventOfType<"gaze">) => void>();
    bus.on("gaze", points);
    gaze.providers.register("gaze", capture.provider);
    config.set("gestures.dwell_ms", 180);
    const normal = registerDwellTargets(
      { bus, config, gaze },
      { targetAt: () => "folder:start", highlight: ordinary, available: () => true },
    );
    const practice = registerDwellTargets(
      { bus, config, gaze },
      {
        targetAt: () => "practice:folder",
        practice: true,
        highlight: vi.fn(),
        sampleFor: () => true,
        available: () => true,
        confirm(targetId, sample) {
          applied(sample);
          if (sample) {
            void actions.run("gaze.practice.activate", {
              targetId,
              expectedX: 500,
              expectedY: 250,
              observedX: sample.x,
              observedY: sample.y,
            });
          }
        },
      },
    );
    await actions.run("gaze.start");
    finishCalibration(gaze, capture);
    expect(profiles.size).toBe(1);
    const frame = (blink = 0, x = 0.45) => {
      vi.advanceTimersByTime(60);
      capture.frame(look({ x, y: 0.5 }, { x: 0, y: 0 }, blink, blink));
    };
    for (let index = 0; index < 6; index++) frame();
    expect(applied).not.toHaveBeenCalled();
    expect(ordinary).not.toHaveBeenCalled();
    // Drift during confirmation must never become a training sample.
    frame(0.9, 0.9);
    frame(0, 0.9);
    frame(0.9, 0.9);
    frame(0, 0.9);
    const measured = applied.mock.lastCall?.[0];
    expect(measured?.x).toBeCloseTo(450);
    expect(gaze.state.get().practice?.trials["practice:folder"]).toBeCloseTo(50);
    expect(gaze.state.get().calibration).toMatchObject({ confirmations: 1 });
    await actions.run("gaze.practice.finish");
    frame();
    const corrected = points.mock.lastCall?.[0].x ?? 0;
    expect(corrected).toBeGreaterThan(450);
    expect(corrected).toBeLessThan(500);
    await actions.run("gaze.learn", {
      expectedX: 500,
      expectedY: 250,
      observedX: corrected,
      observedY: 250,
    });
    expect(gaze.state.get().calibration).toMatchObject({ confirmations: 2 });
    await actions.run("gaze.stop");
    await actions.run("gaze.start");
    expect(gaze.state.get().practice?.restored).toBe(true);
    expect(gaze.state.get().calibration).toMatchObject({ confirmations: 2 });
    frame();
    expect(points.mock.lastCall?.[0].x).toBeGreaterThan(corrected);
    await actions.run("gaze.learning.reset");
    expect(gaze.state.get().calibration).toMatchObject({ confirmations: 0 });
    await actions.run("gaze.practice.finish");
    frame();
    expect(points.mock.lastCall?.[0].x).toBeCloseTo(450);
    practice.dispose();
    normal.dispose();
    await actions.run("gaze.stop");
  });

  it("verifies older profiles once and keeps the previous fit if the update is canceled", async () => {
    const { actions, profiles, gaze } = harness();
    const capture = mockCapture(Promise.resolve(), "test camera");
    gaze.providers.register("gaze", capture.provider);
    await actions.run("gaze.start");
    finishCalibration(gaze, capture);
    await actions.run("gaze.stop");

    const saved = [...profiles.values()][0]!;
    delete saved.calibration.validationError;
    await actions.run("gaze.start");
    expect(gaze.state.get().calibration.status).toBe("calibrating");
    await actions.run("gaze.calibrate");
    expect(gaze.state.get().calibration.status).toBe("calibrated");
    expect([...profiles.values()][0]).toBe(saved);

    await actions.run("gaze.refit");
    finishCalibration(gaze, capture);
    expect([...profiles.values()][0]?.calibration.validationError).toBeDefined();
    await actions.run("gaze.stop");
    await actions.run("gaze.start");
    expect(gaze.state.get().practice?.restored).toBe(true);
    await actions.run("gaze.stop");
  });

  it("stops a pending capture and ignores its late callbacks after a restart", async () => {
    const { actions, gaze, report } = harness();
    let makeReady = () => {};
    const first = mockCapture(
      new Promise((resolve) => {
        makeReady = () => resolve();
      }),
    );
    const second = mockCapture();
    const removeFirst = gaze.providers.register("gaze", first.provider);
    const starting = actions.run("gaze.calibrate");
    expect(gaze.state.get().camera).toBe("starting");
    await actions.run("gaze.calibrate");
    expect(first.stop).toHaveBeenCalledOnce();

    const removeSecond = gaze.providers.register("gaze", second.provider);
    await actions.run("gaze.start");
    makeReady();
    await starting;
    first.error(new Error("Stale error"));
    expect(report).not.toHaveBeenCalled();
    expect(gaze.state.get().camera).toBe("on");
    removeSecond();
    expect(gaze.providers.current("gaze")).toBe(first.provider);
    await actions.run("gaze.stop");
    expect(second.stop).toHaveBeenCalledOnce();
    removeFirst();
    expect(gaze.state.get().camera).toBe("unavailable");
  });
});
