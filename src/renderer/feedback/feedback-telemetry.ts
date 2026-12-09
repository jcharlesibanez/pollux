import defaults from "../../../defaults/config.json";
import type { ActionArgs } from "../../core/actions";
import type { EventOfType } from "../../core/events";
import type { EyeLidGeometry, GazePoint } from "../../core/gaze-provider";
import type { GazeDiagnostics } from "../../input/gaze/gaze-tracker";
import type { Runtime } from "../runtime";

export type FeedbackMark = "worked" | "problem";

export interface FeedbackMarker {
  atMs: number;
  kind: FeedbackMark;
}

export interface FeedbackScreenFrame {
  requestedAt: number;
  viewport: { width: number; height: number; scale: number };
  picture: { x: number; y: number; width: number; height: number };
}

type EyeSample = ReturnType<typeof eyeSample>;
type SessionSnapshot = ReturnType<typeof sessionSnapshot>;
type GazeEvent = {
  [Type in "gaze" | "dwell" | "gesture" | "clutch"]: Omit<EventOfType<Type>, "t"> & {
    sourceAtMs: number;
  };
}["gaze" | "dwell" | "gesture" | "clutch"];

type FeedbackSignal =
  | GazeEvent
  | {
      type: "eye-sample";
      eyes: EyeSample;
      sourceAtMs?: number;
      targetLocked: boolean;
      gazePaused: boolean;
      detectors: GazeDiagnostics["detectors"];
    }
  | { type: "session"; state: SessionSnapshot }
  | { type: "action"; name: string; targetId?: string }
  | { type: "foreground"; active: boolean }
  | {
      type: "screen-frame";
      requestedAtMs: number;
      viewport: FeedbackScreenFrame["viewport"];
      picture: FeedbackScreenFrame["picture"];
    };

type FeedbackSources = Pick<Runtime, "bus" | "config" | "gaze" | "state" | "folderPicker">;
type FeedbackEntry = FeedbackSignal & { atMs: number };

function position(point: GazePoint | undefined): GazePoint | null {
  return point && Number.isFinite(point.x) && Number.isFinite(point.y)
    ? { x: point.x, y: point.y }
    : null;
}

function eyelid(eye: EyeLidGeometry | undefined): EyeLidGeometry | null {
  return eye && Number.isFinite(eye.center) && Number.isFinite(eye.opening)
    ? { center: eye.center, opening: eye.opening }
    : null;
}

function eyeSample(face: GazeDiagnostics["face"]) {
  if (!face) return null;
  // Copy measured eye coordinates and blink scores. Other blendshapes, landmark
  // arrays, profile identifiers and camera images are outside the recording format.
  const score = (key: string) => {
    const value = face.blendshapes[key];
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  };
  return {
    combined: position(face.eyes),
    left: position(face.eyeOffsets?.left),
    right: position(face.eyeOffsets?.right),
    ...(face.eyeLids && {
      lids: { left: eyelid(face.eyeLids.left), right: eyelid(face.eyeLids.right) },
    }),
    blinkLeft: score("eyeBlinkLeft"),
    blinkRight: score("eyeBlinkRight"),
    headAngles: position(face.head),
  };
}

function sessionSnapshot({ gaze, state, folderPicker }: FeedbackSources) {
  const { camera, calibration, clutchActive, practice } = gaze.state.get();
  const { workspace, file } = state.get();
  const folder = folderPicker.get();
  return {
    camera,
    calibration:
      calibration.status === "calibrating"
        ? { status: calibration.status, target: calibration.target, retrying: calibration.retrying }
        : calibration,
    clutchActive,
    practice: practice?.trials ?? null,
    workspaceOpen: workspace !== null,
    fileOpen: file !== null,
    folderPicker: folder ? { pending: folder.pending, hasError: Boolean(folder.error) } : null,
  };
}

export function startFeedbackTelemetry(
  sources: FeedbackSources,
  startedAt: number,
  now = () => performance.now(),
) {
  const { bus, config, gaze, state, folderPicker } = sources;
  const keys = Object.keys(defaults) as (keyof typeof defaults)[];
  const settings = Object.fromEntries(
    keys
      .filter((key) => /^(gaze\.|gestures\.|feedback\.|folder\.open\.double_blink\.)/.test(key))
      .map((key) => [key, config.get(key)]),
  );
  const limit = Math.max(
    1,
    Math.min(
      defaults["feedback.max_timeline_entries"],
      config.get("feedback.max_timeline_entries"),
    ),
  );
  const timeline: FeedbackEntry[] = [];
  const markers: FeedbackMarker[] = [];
  let cursor: GazePoint | null = null;
  let droppedEvents = 0;
  let open = true;
  let previousState = "";
  const elapsed = (time = now()) => Math.max(0, Math.round(time - startedAt));

  function record(signal: FeedbackSignal): void {
    if (!open) return;
    if (timeline.length >= limit) {
      droppedEvents++;
      return;
    }
    timeline.push({ ...signal, atMs: elapsed() });
  }

  function trackSession(): void {
    const snapshot = sessionSnapshot(sources);
    const signature = JSON.stringify(snapshot);
    if (signature === previousState) return;
    previousState = signature;
    record({ type: "session", state: snapshot });
  }

  const cleanup = [
    gaze.diagnostics.subscribe(() => {
      const { face, observedAt, gazePaused, targetLocked, detectors } = gaze.diagnostics.get();
      record({
        type: "eye-sample",
        eyes: eyeSample(face),
        ...(observedAt !== undefined && { sourceAtMs: elapsed(observedAt) }),
        gazePaused,
        targetLocked,
        detectors,
      });
    }),
    gaze.state.subscribe(trackSession),
    state.subscribe(trackSession),
    folderPicker.subscribe(trackSession),
    bus.on("gaze", ({ type, x, y, t, confidence }) => {
      cursor = confidence > 0 ? { x, y } : null;
      record({ type, x, y, confidence, sourceAtMs: elapsed(t) });
    }),
    bus.on("dwell", ({ type, targetId, x, y, t }) =>
      record({ type, targetId, x, y, sourceAtMs: elapsed(t) }),
    ),
    bus.on("gesture", ({ type, name, t }) => record({ type, name, sourceAtMs: elapsed(t) })),
    bus.on("clutch", ({ type, active, t }) => record({ type, active, sourceAtMs: elapsed(t) })),
  ];
  trackSession();

  return {
    elapsed,
    caption(): [string, string] {
      const { face, targetLocked, gazePaused } = gaze.diagnostics.get();
      const eyes = eyeSample(face);
      const format = (point: GazePoint | null | undefined) =>
        point ? `${point.x.toFixed(3)}, ${point.y.toFixed(3)}` : "—";
      const iris =
        eyes?.left || eyes?.right
          ? `Iris L ${format(eyes.left)}  R ${format(eyes.right)}`
          : `Iris mean ${format(eyes?.combined)}`;
      const eyeLine = eyes
        ? `${iris}  ·  Blink L ${eyes.blinkLeft?.toFixed(2) ?? "—"}  R ${eyes.blinkRight?.toFixed(2) ?? "—"}`
        : "Eyes unavailable";
      const location = cursor ? `${Math.round(cursor.x)}, ${Math.round(cursor.y)} px` : "—";
      const tracking = targetLocked
        ? "Blink lock"
        : gazePaused
          ? "Tracking held"
          : face
            ? "Tracking"
            : "Searching";
      return [eyeLine, `Cursor ${location}  ·  ${tracking}`];
    },
    action(name: string, args?: ActionArgs): void {
      if (!/^(gaze|folder|explorer|file|scroll|editor\.jump)\./.test(name)) return;
      const targetId = args?.targetId;
      record({ type: "action", name, ...(typeof targetId === "string" && { targetId }) });
    },
    mark(kind: FeedbackMark): FeedbackMarker {
      const marker = { kind, atMs: elapsed() };
      markers.push(marker);
      return marker;
    },
    foreground(active: boolean): void {
      record({ type: "foreground", active });
    },
    screenFrame({ requestedAt, viewport, picture }: FeedbackScreenFrame): void {
      record({ type: "screen-frame", requestedAtMs: elapsed(requestedAt), viewport, picture });
    },
    finish() {
      open = false;
      for (const dispose of cleanup) dispose();
      return { settings, timeline, markers, droppedEvents };
    },
  };
}

export type FeedbackData = ReturnType<ReturnType<typeof startFeedbackTelemetry>["finish"]>;
