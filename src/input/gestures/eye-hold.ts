import type { FaceGestureDetector } from "../../core/face-gesture-detector";

export interface EyeHoldOptions {
  closeThreshold: number;
  openThreshold: number;
  holdMs: number;
  cooldownMs: number;
}

export function createLongBlink(options: EyeHoldOptions): FaceGestureDetector {
  const hold = createEyeHoldDetector(options);
  return {
    get state() {
      return hold.state;
    },
    reset: hold.reset,
    frame({ face, t }) {
      const left = face?.blendshapes["eyeBlinkLeft"];
      const right = face?.blendshapes["eyeBlinkRight"];
      if (left !== undefined && right !== undefined) return hold.update(Math.min(left, right), t);
      hold.reset();
      return false;
    },
  };
}

export function createLeftWink(options: EyeHoldOptions): FaceGestureDetector {
  return createWink(options, "eyeBlinkLeft", "eyeBlinkRight");
}

export function createRightWink(options: EyeHoldOptions): FaceGestureDetector {
  return createWink(options, "eyeBlinkRight", "eyeBlinkLeft");
}

function createWink(
  options: EyeHoldOptions,
  winkEye: "eyeBlinkLeft" | "eyeBlinkRight",
  otherEye: "eyeBlinkLeft" | "eyeBlinkRight",
): FaceGestureDetector {
  const hold = createEyeHoldDetector(options);
  return {
    get state() {
      return hold.state;
    },
    reset: hold.reset,
    frame({ face, t }) {
      const wink = face?.blendshapes[winkEye];
      const other = face?.blendshapes[otherEye];
      if (wink !== undefined && other !== undefined && other <= options.openThreshold) {
        return hold.update(wink, t);
      }
      // Closing the other eye cancels a wink in progress.
      hold.reset();
      return false;
    },
  };
}

type EyeHoldState = "untracked" | "open" | "closed" | "cooldown";

function createEyeHoldDetector(options: EyeHoldOptions) {
  const { closeThreshold, openThreshold, holdMs, cooldownMs } = options;
  let closedAt: number | null = null;
  let cooldownUntil = -Infinity;
  let state: EyeHoldState = "untracked";

  return {
    get state() {
      return state;
    },
    reset(this: void): void {
      closedAt = null;
      state = "untracked";
    },
    /** Fire once when the eye or eyes reopen after a sustained closure. */
    update(score: number, t: number): boolean {
      let confirmed = false;
      if (closedAt === null && score >= closeThreshold) {
        closedAt = t;
      } else if (closedAt !== null && score <= openThreshold) {
        confirmed = closedAt >= cooldownUntil && t - closedAt >= holdMs;
        if (confirmed) cooldownUntil = t + cooldownMs;
        closedAt = null;
      }
      state = t < cooldownUntil ? "cooldown" : closedAt === null ? "open" : "closed";
      return confirmed;
    },
  };
}
