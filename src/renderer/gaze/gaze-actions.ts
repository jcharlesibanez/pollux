import type { FaceGestureDetector } from "../../core/face-gesture-detector";
import type { ActionArgs } from "../../core/actions";
import type { Dispose } from "../../core/dispose";
import type { GazeProvider, GazeSession } from "../../core/gaze-provider";
import { createProviderRegistry, type ProviderRegistry } from "../../core/providers";
import {
  createGazeTracker,
  type CalibrationState,
  type GazeDiagnostics,
  type GazeViewport,
} from "../../input/gaze/gaze-tracker";
import { createDoubleBlink, type DoubleBlinkOptions } from "../../input/gestures/double-blink";
import {
  createLeftWink,
  createLongBlink,
  createRightWink,
  type EyeHoldOptions,
} from "../../input/gestures/eye-hold";
import type { Runtime } from "../runtime";
import { createStore, type Store } from "../store";
import { readGazeConfig } from "./gaze-config";
import { gazeProfiles } from "./gaze-profile-storage";

type CameraState = "unavailable" | "off" | "starting" | "on";
type DetectorOptions = EyeHoldOptions & { doubleBlink: DoubleBlinkOptions };

export const practiceButtons = [
  { id: "practice:folder", label: "Open folder" },
  { id: "practice:file", label: "Choose file" },
  { id: "practice:page", label: "Next page" },
] as const;

export interface GazePractice {
  restored: boolean;
  trials: Readonly<Record<string, number | null>>;
}

export interface GazeState {
  camera: CameraState;
  calibration: CalibrationState;
  clutchActive: boolean;
  eyeHold: EyeHoldOptions | null;
  doubleBlinkCloseThreshold: number | null;
  foreground: boolean;
  practice: GazePractice | null;
}

export interface GazeRuntime {
  providers: ProviderRegistry<GazeProvider>;
  detectors: ProviderRegistry<(options: DetectorOptions) => FaceGestureDetector>;
  state: Store<GazeState>;
  diagnostics: Store<GazeDiagnostics>;
}

interface GazeEnvironment {
  now: () => number;
  viewport: () => GazeViewport;
  hasFocus: () => boolean;
  watchForeground: (listener: (foreground: boolean) => void) => Dispose;
  screenKey: () => string;
  profiles: typeof gazeProfiles;
  gestureAction: (name: (typeof faceGestures)[number][0], action: string) => string;
}

interface ActiveSession {
  tracker: ReturnType<typeof createGazeTracker>;
  capture: GazeSession | null;
  ready: boolean;
  foreground: boolean;
  unwatch: Dispose;
  profileKey: string | undefined;
  frameTimeout: ReturnType<typeof setTimeout> | undefined;
}

const faceGestures = [
  ["long_blink", createLongBlink],
  ["wink_left", createLeftWink],
  ["wink_right", createRightWink],
] as const;

function windowIsActive(): boolean {
  return !document.hidden && document.hasFocus();
}

function displayKey(): string {
  // Chromium exposes the work area's screen coordinates for distinguishing similar displays.
  const properties = window.screen as Screen & { availLeft?: number; availTop?: number };
  return JSON.stringify([
    properties.width,
    properties.height,
    properties.availLeft,
    properties.availTop,
    window.devicePixelRatio,
  ]);
}

function watchWindow(listener: (foreground: boolean) => void): Dispose {
  if (typeof window === "undefined") return () => undefined;
  const controller = new AbortController();
  const { signal } = controller;
  const sync = () => listener(windowIsActive());
  window.addEventListener("focus", sync, { signal });
  window.addEventListener("blur", () => listener(false), { signal });
  document.addEventListener("visibilitychange", sync, { signal });
  return () => controller.abort();
}

function feedback(args: ActionArgs) {
  const { expectedX, expectedY, observedX, observedY } = args;
  const isCoordinate = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value);
  if (
    !isCoordinate(expectedX) ||
    !isCoordinate(expectedY) ||
    !isCoordinate(observedX) ||
    !isCoordinate(observedY)
  )
    return null;
  return { expected: { x: expectedX, y: expectedY }, observed: { x: observedX, y: observedY } };
}

export function registerGazeActions(
  {
    actions,
    bus,
    clearError,
    config,
    report,
    run,
  }: Pick<Runtime, "actions" | "bus" | "config" | "report" | "run"> & { clearError: () => void },
  {
    now = () => performance.now(),
    viewport = () => ({
      width: window.innerWidth,
      height: window.innerHeight,
      left: window.screenX + (window.outerWidth - window.innerWidth) / 2,
      top: window.screenY + window.outerHeight - window.innerHeight,
      scale: window.devicePixelRatio,
    }),
    hasFocus = windowIsActive,
    watchForeground = watchWindow,
    screenKey = displayKey,
    profiles = gazeProfiles,
    gestureAction = (_name, action) => action,
  }: Partial<GazeEnvironment> = {},
): GazeRuntime {
  const providers = createProviderRegistry<GazeProvider>();
  const detectors = createProviderRegistry<(options: DetectorOptions) => FaceGestureDetector>();
  for (const [name, create] of faceGestures) detectors.register(name, create);
  detectors.register("double_blink", ({ doubleBlink }) => createDoubleBlink(doubleBlink));
  const state = createStore<GazeState>({
    camera: "unavailable",
    calibration: { status: "uncalibrated" },
    clutchActive: false,
    eyeHold: null,
    doubleBlinkCloseThreshold: null,
    foreground: true,
    practice: null,
  });
  const diagnostics = createStore<GazeDiagnostics>({
    face: null,
    detectors: {},
    targetLocked: false,
    gazePaused: false,
  });
  let active: ActiveSession | null = null;

  function idleCameraState(): CameraState {
    return providers.current("gaze") ? "off" : "unavailable";
  }

  function canActivateClutch(current: GazeState): boolean {
    return (
      current.camera === "on" &&
      current.calibration.status === "calibrated" &&
      !current.practice &&
      current.foreground &&
      hasFocus()
    );
  }

  function setClutch(active: boolean): void {
    const current = state.get();
    if (active === current.clutchActive || (active && !canActivateClutch(current))) return;
    bus.emit({ type: "clutch", active, t: now() });
  }

  bus.on("clutch", ({ active }) => {
    state.update((current) => {
      if (active && !canActivateClutch(current)) return current;
      return current.clutchActive === active ? current : { ...current, clutchActive: active };
    });
  });

  function stop(): void {
    const session = active;
    if (!session) return;
    active = null;
    clearTimeout(session.frameTimeout);
    session.unwatch();
    try {
      session.capture?.stop();
    } finally {
      session.tracker.reset(now());
      if (!active)
        state.update((current) => ({
          ...current,
          camera: idleCameraState(),
          eyeHold: null,
          doubleBlinkCloseThreshold: null,
        }));
    }
  }

  providers.onChange(() => {
    // A replacement is used on the next start. Don't restart capture during a session.
    if (!active) state.update((current) => ({ ...current, camera: idleCameraState() }));
  });

  actions.register("gaze.start", async () => {
    if (active) return;
    const provider = providers.current("gaze");
    if (!provider) throw new Error("No gaze provider is registered.");

    const settings = readGazeConfig(config);
    const { eyeHold, doubleBlink } = settings;
    const detectorOptions: DetectorOptions = {
      ...eyeHold,
      doubleBlink: { ...eyeHold, ...doubleBlink },
    };
    const profileKey = () => {
      const cameraKey = session.capture?.profileKey;
      return cameraKey
        ? JSON.stringify([cameraKey, screenKey(), settings.headPoseWeight])
        : undefined;
    };
    const tracker = createGazeTracker({
      ...settings,
      bus,
      viewport,
      detectors: detectors.entries().map(([name, create]) => [name, create(detectorOptions)]),
      blinkOpenThreshold: settings.eyeHold.openThreshold,
      onCalibration(calibration) {
        state.update((current) => ({
          ...current,
          calibration,
          practice: calibration.status === "calibrated" ? current.practice : null,
        }));
        if (calibration.status !== "calibrated") setClutch(false);
      },
      onDiagnostics: (next) => diagnostics.update(() => next),
      onProfile(profile, newFit) {
        if (newFit) session.profileKey = profileKey();
        if (session.profileKey) profiles.write(session.profileKey, profile);
        if (newFit) run("gaze.practice");
      },
    });
    const session: ActiveSession = {
      tracker,
      capture: null,
      ready: false,
      foreground: hasFocus(),
      unwatch: () => undefined,
      profileKey: undefined,
      frameTimeout: undefined,
    };
    active = session;
    state.update((current) => ({
      ...current,
      camera: "starting",
      eyeHold: settings.eyeHold,
      doubleBlinkCloseThreshold: doubleBlink.closeThreshold,
      foreground: session.foreground,
    }));
    session.unwatch = watchForeground((foreground) => {
      if (active !== session || session.foreground === foreground) return;
      session.foreground = foreground;
      clearTimeout(session.frameTimeout);
      setClutch(false);
      tracker.suspend(now());
      state.update((current) => ({ ...current, foreground }));
    });

    try {
      session.capture = provider.start({
        frame(frame) {
          if (active !== session || !session.ready || !session.foreground || !hasFocus()) return;
          if (!tracker.frame(frame) || active !== session) return;
          clearTimeout(session.frameTimeout);
          session.frameTimeout = setTimeout(() => {
            if (active === session) tracker.frame({ face: null, t: now() });
          }, settings.calibration.maxGapMs);
        },
        error(error) {
          if (active !== session) return;
          try {
            stop();
          } finally {
            report(error);
          }
        },
      });
      if (active !== session) session.capture.stop();
      await session.capture.ready;
      if (active !== session) return;
      session.ready = true;
      clearError();
      state.update((current) => ({ ...current, camera: "on" }));
      session.profileKey = profileKey();
      if (session.profileKey) {
        const stored = profiles.read(session.profileKey);
        // Older profiles can still serve as a fallback while the new fit is verified.
        if (stored && tracker.restore(stored, now()) && stored.calibration.validationError) {
          await actions.run("gaze.practice", { restored: true });
          return;
        }
      }
      tracker.calibrate(now());
    } catch (error) {
      if (active !== session) return;
      stop();
      throw error;
    }
  });

  actions.register("gaze.stop", stop);
  actions.register("gaze.calibrate", () => {
    if (!active) return actions.run("gaze.start");
    if (!active.ready) return actions.run("gaze.stop");
    const { calibration, practice } = state.get();
    if (calibration.status === "calibrating") active.tracker.cancel(now());
    else if (practice || calibration.status !== "calibrated") return actions.run("gaze.refit");
    else return actions.run("gaze.practice");
  });

  actions.register("gaze.refit", () => {
    if (active?.ready) active.tracker.calibrate(now());
  });
  actions.register("gaze.practice", ({ args }) => {
    if (!active?.ready || state.get().calibration.status !== "calibrated") return;
    setClutch(false);
    active.tracker.suspend(now());
    state.update((current) => ({
      ...current,
      practice: { restored: args.restored === true, trials: {} },
    }));
  });
  actions.register("gaze.practice.finish", () => {
    if (!active?.ready || !state.get().practice) return;
    active.tracker.suspend(now());
    state.update((current) => ({ ...current, practice: null }));
  });
  actions.register("gaze.learning.reset", () => {
    if (active?.ready) active.tracker.resetLearning();
  });
  actions.register("gaze.learn", ({ args }) => {
    if (!active?.ready || !active.foreground || state.get().practice || !hasFocus()) return;
    const sample = feedback(args);
    if (sample) active.tracker.learn(sample.expected, sample.observed, false);
  });
  actions.register("gaze.practice.activate", ({ args }) => {
    const { targetId } = args;
    const { practice } = state.get();
    if (!active?.ready || !practice || !practiceButtons.some(({ id }) => id === targetId)) return;
    const sample = feedback(args);
    if (sample) active.tracker.learn(sample.expected, sample.observed, true);
    const error = sample
      ? Math.hypot(sample.expected.x - sample.observed.x, sample.expected.y - sample.observed.y)
      : null;
    state.update((current) => ({
      ...current,
      practice: { ...practice, trials: { ...practice.trials, [String(targetId)]: error } },
    }));
  });
  actions.register("gaze.clutch.toggle", () => setClutch(!state.get().clutchActive));
  actions.register("gaze.clutch.release", () => setClutch(false));

  bus.on("gesture", ({ name }) => {
    if (!active?.ready || !active.foreground || !hasFocus()) return;
    const binding = faceGestures.find(([gesture]) => gesture === name);
    if (!binding) return;
    const action = gestureAction(binding[0], config.get(`gestures.${binding[0]}.action`));
    if (action) run(action);
  });

  return { providers, detectors, state, diagnostics };
}
