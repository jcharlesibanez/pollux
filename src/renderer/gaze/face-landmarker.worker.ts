import { FaceLandmarker, type FaceLandmarkerResult } from "@mediapipe/tasks-vision";
import loaderUrl from "@mediapipe/tasks-vision/vision_wasm_module_internal.js?url";
import wasmUrl from "@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url";
import type { FaceFrame, FaceObservation } from "../../core/gaze-provider";
import { readFaceGeometry } from "../../input/gaze/face-geometry";
import modelUrl from "./assets/face-landmarker.task?url";

export interface FaceWorkerFrame {
  bitmap: ImageBitmap;
  t: number;
}

export type FaceWorkerMessage =
  | { type: "ready" }
  | { type: "observation"; frame: FaceFrame }
  | { type: "error"; message: string };

function send(message: FaceWorkerMessage): void {
  self.postMessage(message);
}

function readObservation(
  result: FaceLandmarkerResult,
  aspectRatio: number,
): FaceObservation | null {
  const landmarks = result.faceLandmarks[0];
  const pose = result.facialTransformationMatrixes[0];
  if (!landmarks || !pose) return null;
  const geometry = readFaceGeometry(landmarks, pose.data, aspectRatio);
  if (!geometry) return null;
  const categories = result.faceBlendshapes[0]?.categories ?? [];
  return {
    ...geometry,
    blendshapes: Object.fromEntries(
      categories.map(({ categoryName, score }) => [categoryName, score]),
    ),
  };
}

function assetUrl(asset: string): string {
  return new URL(asset, self.location.href).href;
}

function reportError(error: unknown): void {
  send({ type: "error", message: error instanceof Error ? error.message : String(error) });
}

async function initialize(): Promise<void> {
  const landmarker = await FaceLandmarker.createFromOptions(
    { wasmLoaderPath: assetUrl(loaderUrl), wasmBinaryPath: assetUrl(wasmUrl) },
    {
      baseOptions: { modelAssetPath: assetUrl(modelUrl), delegate: "CPU" },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    },
  );

  self.onmessage = ({ data }: MessageEvent<FaceWorkerFrame>) => {
    const { bitmap, t } = data;
    try {
      const result = landmarker.detectForVideo(bitmap, t);
      const face = readObservation(result, bitmap.width / bitmap.height);
      send({ type: "observation", frame: { face, t } });
    } catch (error) {
      reportError(error);
    } finally {
      bitmap.close();
    }
  };
  send({ type: "ready" });
}

void initialize().catch(reportError);
