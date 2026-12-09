import type { EyeLidGeometry, EyeRay, FaceObservation, GazePoint } from "../../core/gaze-provider";

type FaceGeometry = Pick<
  FaceObservation,
  "eyes" | "eyeOffsets" | "eyeLids" | "eyeRays" | "head" | "cameraPose"
>;

// Eye-corner midpoints and width in the MediaPipe canonical face model.
const canonicalEye = { x: 3.151, y: 2.625, z: 3.466, width: 2.656 };
const nominalEyeballRadiusCm = 1.2;

function cameraEye(pose: readonly number[], x: number, iris: GazePoint): EyeRay | undefined {
  const radius = nominalEyeballRadiusCm / canonicalEye.width;
  const u = iris.x / radius;
  const v = -iris.y / radius;
  const front = 1 - u * u - v * v;
  if (front <= 0) return undefined;

  // Rotate the approximate optical axis from the head to the camera. The local
  // iris offset uses image-down y; the canonical mesh uses positive-up y.
  const w = Math.sqrt(front);
  const transform = (row: number, localX: number, localY: number, localZ: number) =>
    pose[row]! * localX + pose[row + 4]! * localY + pose[row + 8]! * localZ;
  const forward = transform(2, u, v, w);
  const origin = {
    x: pose[12]! + transform(0, x, canonicalEye.y, canonicalEye.z),
    y: -(pose[13]! + transform(1, x, canonicalEye.y, canonicalEye.z)),
    depth: -(pose[14]! + transform(2, x, canonicalEye.y, canonicalEye.z)),
  };
  const slope = { x: transform(0, u, v, w) / forward, y: -transform(1, u, v, w) / forward };
  if (
    forward <= 0 ||
    origin.depth <= 0 ||
    ![origin.x, origin.y, origin.depth, slope.x, slope.y].every(Number.isFinite)
  )
    return undefined;
  return { origin, slope };
}

function irisOffset(
  corners: readonly [GazePoint | undefined, GazePoint | undefined],
  iris: GazePoint | undefined,
  upperLid: GazePoint | undefined,
  lowerLid: GazePoint | undefined,
  aspectRatio: number,
): { point: GazePoint; weight: number; lids?: EyeLidGeometry } | null {
  const [left, right] = corners;
  if (!left || !right || !iris) return null;

  // Landmarks are normalized separately by width and height. Measure the offset in the
  // eye's own coordinate system to remove image scale, face position and in-plane roll.
  const dx = (right.x - left.x) * aspectRatio;
  const dy = right.y - left.y;
  const widthSquared = dx * dx + dy * dy;
  if (!Number.isFinite(widthSquared) || widthSquared === 0) return null;
  const centerX = (left.x + right.x) / 2;
  const centerY = (left.y + right.y) / 2;
  const irisX = (iris.x - centerX) * aspectRatio;
  const irisY = iris.y - centerY;
  if (!Number.isFinite(irisX) || !Number.isFinite(irisY)) return null;

  const vertical = (point: GazePoint) =>
    ((point.y - centerY) * dx - (point.x - centerX) * aspectRatio * dy) / widthSquared;
  const upper = upperLid ? vertical(upperLid) : NaN;
  const lower = lowerLid ? vertical(lowerLid) : NaN;
  const opening = lower - upper;
  const lids =
    Number.isFinite(opening) && opening > 0 ? { center: (upper + lower) / 2, opening } : undefined;

  return {
    point: {
      x: (irisX * dx + irisY * dy) / widthSquared,
      y: (irisY * dx - irisX * dy) / widthSquared,
    },
    weight: widthSquared,
    ...(lids && { lids }),
  };
}

/** Reduces the MediaPipe face mesh and its column-major pose matrix to gaze inputs. */
export function readFaceGeometry(
  landmarks: readonly GazePoint[],
  pose: readonly number[],
  aspectRatio: number,
): FaceGeometry | null {
  // Each pair is ordered image left to right so both eyes use the same axes.
  const left = irisOffset(
    [landmarks[33], landmarks[133]],
    landmarks[468],
    landmarks[159],
    landmarks[145],
    aspectRatio,
  );
  const right = irisOffset(
    [landmarks[362], landmarks[263]],
    landmarks[473],
    landmarks[386],
    landmarks[374],
    aspectRatio,
  );
  if ((!left && !right) || pose.length !== 16) return null;

  // The third column rotates the forward vector. Convert from MediaPipe's positive-up
  // metric space to positive-down image axes. Depth is positive in front of its camera.
  const forwardX = pose[8] ?? NaN;
  const forwardY = pose[9] ?? NaN;
  const forwardZ = pose[10] ?? NaN;
  const length = Math.hypot(forwardX, forwardY, forwardZ);
  if (!Number.isFinite(length) || length === 0) return null;
  const x = pose[12] ?? NaN;
  const y = -(pose[13] ?? NaN);
  const depth = -(pose[14] ?? NaN);
  const roll = Math.atan2(-(pose[1] ?? NaN), pose[0] ?? NaN);
  const cameraPose =
    depth > 0 && [x, y, depth, roll].every(Number.isFinite) ? { x, y, depth, roll } : undefined;
  const rightRay = left && cameraEye(pose, -canonicalEye.x, left.point);
  const leftRay = right && cameraEye(pose, canonicalEye.x, right.point);

  // A foreshortened eye amplifies landmark noise when normalized by its width.
  const eyes =
    left && right
      ? {
          x:
            (left.point.x * left.weight + right.point.x * right.weight) /
            (left.weight + right.weight),
          y:
            (left.point.y * left.weight + right.point.y * right.weight) /
            (left.weight + right.weight),
        }
      : (left ?? right)!.point;
  return {
    eyes,
    // Pair iris offsets with the subject's left/right blink scores.
    eyeOffsets: { ...(right && { left: right.point }), ...(left && { right: left.point }) },
    eyeLids: { ...(right?.lids && { left: right.lids }), ...(left?.lids && { right: left.lids }) },
    ...(leftRay && rightRay && { eyeRays: { left: leftRay, right: rightRay } }),
    head: {
      x: Math.atan2(forwardX, forwardZ),
      y: Math.atan2(-forwardY, Math.hypot(forwardX, forwardZ)),
    },
    ...(cameraPose && { cameraPose }),
  };
}
