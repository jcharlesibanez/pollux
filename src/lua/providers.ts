import type { FaceGestureDetector } from "../core/face-gesture-detector";
import type { FaceFrame, GazePoint, GazeProvider } from "../core/gaze-provider";
import type { Dispose } from "../core/dispose";
import type { ModelRouter, SpeechProvider } from "../core/voice-provider";
import type { Runtime } from "../renderer/runtime";
import { luaFunction, luaString, luaTable } from "./values";

function textResult(value: unknown, description: string): Promise<string> {
  return Promise.resolve(value).then((text) => {
    if (typeof text !== "string") throw new TypeError(`${description} must return a string.`);
    return text;
  });
}

function finite(value: unknown, description: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${description} must be a finite number.`);
  }
  return value;
}

function point(value: unknown, description: string): GazePoint {
  const { x, y } = luaTable(value, description);
  return { x: finite(x, `${description}.x`), y: finite(y, `${description}.y`) };
}

function faceFrame(value: unknown): FaceFrame {
  const { t, face } = luaTable(value, "Gaze frame");
  const time = finite(t, "Gaze frame timestamp");
  if (face == null) return { t: time, face: null };
  const { eyes, head, blendshapes, cameraPose } = luaTable(face, "Face observation");
  const pose = cameraPose == null ? null : luaTable(cameraPose, "Face camera pose");
  return {
    t: time,
    face: {
      eyes: point(eyes, "Face eyes"),
      head: point(head, "Face head pose"),
      ...(pose && {
        cameraPose: {
          ...point(pose, "Face camera position"),
          depth: finite(pose.depth, "Face camera depth"),
          roll: finite(pose.roll, "Face camera roll"),
        },
      }),
      blendshapes: Object.fromEntries(
        Object.entries(luaTable(blendshapes, "Face blendshapes")).map(([name, score]) => [
          name,
          finite(score, "Blendshape score"),
        ]),
      ),
    },
  };
}

function gazeProvider(value: unknown): GazeProvider {
  const start = luaFunction(luaTable(value, "Gaze provider").start, "Gaze provider.start");
  return {
    start(sink) {
      const session = luaTable(
        start({ frame: (frame: unknown) => sink.frame(faceFrame(frame)), error: sink.error }),
        "Gaze session",
      );
      return {
        ready: Promise.resolve(session.ready).then(() => {}),
        stop: luaFunction(session.stop, "Gaze session.stop"),
      };
    },
  };
}

function speechProvider(value: unknown): SpeechProvider {
  const start = luaFunction(luaTable(value, "Speech provider").start, "Speech provider.start");
  return {
    start(onError) {
      const capture = luaTable(start(onError), "Speech capture");
      const finish = luaFunction(capture.finish, "Speech capture.finish");
      return {
        ready: Promise.resolve(capture.ready).then(() => {}),
        finish: () => textResult(finish(), "Speech capture.finish"),
        cancel: luaFunction(capture.cancel, "Speech capture.cancel"),
      };
    },
  };
}

function modelProvider(value: unknown): ModelRouter {
  const propose = luaFunction(luaTable(value, "Model provider").propose, "Model provider.propose");
  return {
    propose(request) {
      const job = luaTable(propose(structuredClone(request)), "Model request");
      return {
        result: textResult(job.result, "Model request.result"),
        cancel: luaFunction(job.cancel, "Model request.cancel"),
      };
    },
  };
}

function faceDetector(value: unknown): FaceGestureDetector {
  const detector = luaTable(value, "Gesture detector");
  const frame = luaFunction(detector.frame, "Gesture detector.frame");
  return {
    get state() {
      const state =
        typeof detector.state === "function"
          ? luaFunction(detector.state, "Gesture detector.state")()
          : detector.state;
      return typeof state === "string" ? state : "idle";
    },
    get locksTarget() {
      return typeof detector.locksTarget === "function"
        ? luaFunction(detector.locksTarget, "Gesture detector.locksTarget")() === true
        : detector.locksTarget === true;
    },
    frame(observation) {
      const input = structuredClone(observation);
      // These measurements are inputs to Pollux's calibration fitter.
      if (input.face) {
        delete input.face.eyeLids;
        delete input.face.eyeRays;
      }
      return frame(input) === true;
    },
    reset: luaFunction(detector.reset, "Gesture detector.reset"),
  };
}

export function registerLuaProvider(
  runtime: Pick<Runtime, "gaze" | "voice">,
  name: string,
  value: unknown,
): Dispose {
  switch (name) {
    case "gaze":
      return runtime.gaze.providers.register(name, gazeProvider(value));
    case "speech":
      return runtime.voice.speech.register(name, speechProvider(value));
    case "model":
    case "model.cloud":
      return runtime.voice.models.register(name, modelProvider(value));
    default: {
      if (!name.startsWith("gesture:")) throw new Error(`Unknown provider '${name}'.`);
      const gesture = luaString(name.slice("gesture:".length), "Gesture name");
      const create = luaFunction(value, "Gesture provider factory");
      return runtime.gaze.detectors.register(gesture, (options) =>
        faceDetector(create(structuredClone(options))),
      );
    }
  }
}
