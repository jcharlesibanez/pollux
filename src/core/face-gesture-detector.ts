import type { FaceFrame } from "./gaze-provider";

export interface FaceGestureDetector {
  readonly state: string;
  /** A confirmation is in progress. Hold the previously highlighted target until it resolves. */
  readonly locksTarget?: boolean;
  /** Returns true on the frame that completes the gesture. */
  frame(frame: FaceFrame): boolean;
  /** Clears a pending gesture when observations go stale. */
  reset(): void;
}
