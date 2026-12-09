import type { FaceGestureDetector } from "../../core/face-gesture-detector";

export interface DoubleBlinkOptions {
  openThreshold: number;
  closeThreshold: number;
  cooldownMs: number;
  minClosedMs: number;
  maxBlinkMs: number;
  maxOpenMs: number;
}

export function createDoubleBlink(options: DoubleBlinkOptions): FaceGestureDetector {
  const { openThreshold, closeThreshold, cooldownMs, minClosedMs, maxBlinkMs, maxOpenMs } = options;
  let ready = false;
  let blinkStartedAt: number | null = null;
  let bothClosingAt: number | null = null;
  let fullyClosed = false;
  let firstOpenedAt: number | null = null;
  let cooldownUntil = -Infinity;
  let confirmed = false;
  let coolingDown = false;

  function reset(): void {
    ready = false;
    blinkStartedAt = null;
    bothClosingAt = null;
    fullyClosed = false;
    firstOpenedAt = null;
    confirmed = false;
  }

  return {
    get locksTarget() {
      return blinkStartedAt !== null || firstOpenedAt !== null || confirmed;
    },
    get state() {
      if (confirmed) return "confirmed";
      if (coolingDown) return "cooldown";
      if (blinkStartedAt !== null) return firstOpenedAt === null ? "first blink" : "second blink";
      if (firstOpenedAt !== null) return "between blinks";
      return ready ? "open" : "waiting for open eyes";
    },
    reset,
    frame({ face, t }) {
      const left = face?.blendshapes["eyeBlinkLeft"];
      const right = face?.blendshapes["eyeBlinkRight"];
      confirmed = false;
      coolingDown = t < cooldownUntil;
      if (left === undefined || right === undefined || coolingDown) {
        reset();
        return false;
      }

      const open = Math.max(left, right) <= openThreshold;
      if (
        (blinkStartedAt !== null && t - blinkStartedAt > maxBlinkMs) ||
        (blinkStartedAt === null && firstOpenedAt !== null && t - firstOpenedAt > maxOpenMs)
      ) {
        reset();
      }

      if (!open) {
        // A gaze point becomes unreliable as soon as either eye starts to close.
        if (ready) {
          blinkStartedAt = t;
          ready = false;
        }
        if (blinkStartedAt !== null) {
          const lessClosed = Math.min(left, right);
          // Include the bilateral closing phase even if the camera saw just one fully closed frame.
          if (lessClosed > openThreshold) bothClosingAt ??= t;
          if (lessClosed >= closeThreshold) fullyClosed = true;
        }
        return false;
      }

      ready = true;
      if (blinkStartedAt === null) return false;
      blinkStartedAt = null;
      const wasBlink = fullyClosed && bothClosingAt !== null && t - bothClosingAt >= minClosedMs;
      bothClosingAt = null;
      fullyClosed = false;
      if (!wasBlink) {
        firstOpenedAt = null;
        return false;
      }
      if (firstOpenedAt === null) {
        firstOpenedAt = t;
        return false;
      }

      firstOpenedAt = null;
      cooldownUntil = t + cooldownMs;
      confirmed = true;
      return true;
    },
  };
}
