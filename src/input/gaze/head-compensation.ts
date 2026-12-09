import type { FaceCameraPose, FaceObservation, GazePoint } from "../../core/gaze-provider";

export interface HeadReference {
  pose: FaceCameraPose;
  direction: GazePoint;
}

export function gazeDirection(face: FaceObservation, weight: number): GazePoint {
  if (weight === 0) return face.eyes;
  const roll = face.cameraPose?.roll ?? 0;
  const cos = Math.cos(roll);
  const sin = Math.sin(roll);
  return {
    x: face.eyes.x * cos - face.eyes.y * sin + weight * face.head.x,
    y: face.eyes.x * sin + face.eyes.y * cos + weight * face.head.y,
  };
}

/** Projects the direction back to the head position used for calibration. */
export function compensateHeadPosition(
  direction: GazePoint,
  pose: FaceCameraPose | undefined,
  reference: HeadReference | null,
  weight: number,
): GazePoint {
  if (weight === 0 || !pose || !reference || pose.depth <= 0 || reference.pose.depth <= 0)
    return direction;
  const base = reference.direction;
  const scale = pose.depth / reference.pose.depth;
  return {
    x:
      base.x +
      (direction.x - base.x) * scale +
      (weight * (pose.x - reference.pose.x)) / reference.pose.depth,
    y:
      base.y +
      (direction.y - base.y) * scale +
      (weight * (pose.y - reference.pose.y)) / reference.pose.depth,
  };
}
