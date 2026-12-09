import type { Dispose } from "./dispose";

export interface GazePoint {
  x: number;
  y: number;
}

export interface CameraPoint extends GazePoint {
  /** Forward distance from the camera, in the same units as x and y. */
  depth: number;
}

export interface FaceCameraPose extends CameraPoint {
  /** In-plane head rotation in image coordinates, in radians. */
  roll: number;
}

export interface EyeLidGeometry {
  /** Eyelid midpoint relative to the eye corners, in eye widths. */
  center: number;
  /** Distance between the upper and lower eyelids, in eye widths. */
  opening: number;
}

export interface EyeRay {
  /** Estimated eye position in camera coordinates, with x right and y down. */
  origin: CameraPoint;
  /** Change in x and y for one unit of travel toward the camera plane. */
  slope: GazePoint;
}

export interface EyeRays {
  left: EyeRay;
  right: EyeRay;
}

export interface FaceObservation {
  /** Mean iris offset from the center of each eye, measured in eye widths. */
  eyes: GazePoint;
  /** Optional subject-left and subject-right iris offsets, in the same units as eyes. */
  eyeOffsets?: { left?: GazePoint; right?: GazePoint };
  eyeLids?: { left?: EyeLidGeometry; right?: EyeLidGeometry };
  /** Optional binocular geometry for screen projection. */
  eyeRays?: EyeRays;
  /** Head yaw and pitch in radians, in camera image coordinates. */
  head: GazePoint;
  /** Optional position and roll in camera space, with x right and y down. */
  cameraPose?: FaceCameraPose;
  blendshapes: Readonly<Record<string, number>>;
}

export interface FaceFrame {
  /** Capture time on the renderer's monotonic clock, in milliseconds. */
  t: number;
  face: FaceObservation | null;
}

export interface GazeSession {
  ready: Promise<void>;
  /** Optional stable local identifier for restoring a calibration after capture is ready. */
  readonly profileKey?: string | undefined;
  /** Stops capture and releases resources, including during startup. */
  stop: Dispose;
}

export interface GazeProvider {
  start(sink: { frame: (frame: FaceFrame) => void; error: (error: unknown) => void }): GazeSession;
}
