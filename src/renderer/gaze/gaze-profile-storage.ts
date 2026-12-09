import type { GazePoint } from "../../core/gaze-provider";
import type { GazeCalibration } from "../../input/gaze/calibration";
import { eyeFeatureCount } from "../../input/gaze/calibration-model";
import type { GazeProfile, GazeViewport } from "../../input/gaze/gaze-profile";
import type { HeadReference } from "../../input/gaze/head-compensation";
import { headMotionFeatureCount } from "../../input/gaze/head-motion";
import { eyePlaneTermCount } from "../../input/gaze/screen-plane";

const storageKey = "pollux.gaze.profile.v1";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function point(value: unknown): value is GazePoint {
  return record(value) && finite(value.x) && finite(value.y);
}

function vector(value: unknown, length: number): value is number[] {
  return Array.isArray(value) && value.length === length && value.every(finite);
}

function map(value: Record<string, unknown>, extras = 0): boolean {
  const { origin, scale, horizontal, vertical } = value;
  return (
    point(origin) &&
    finite(scale) &&
    scale > 0 &&
    Array.isArray(horizontal) &&
    (horizontal.length === 3 + extras || horizontal.length === 6 + extras) &&
    vector(horizontal, horizontal.length) &&
    vector(vertical, horizontal.length)
  );
}

function cameraPose(value: unknown): boolean {
  return (
    point(value) && record(value) && finite(value.roll) && finite(value.depth) && value.depth > 0
  );
}

function headMotion(value: unknown): boolean {
  return (
    record(value) &&
    record(value.center) &&
    point(value.center.head) &&
    (value.center.pose === undefined || cameraPose(value.center.pose)) &&
    vector(value.horizontal, headMotionFeatureCount) &&
    vector(value.vertical, headMotionFeatureCount) &&
    vector(value.limits, headMotionFeatureCount) &&
    value.limits.every((limit) => limit >= 0)
  );
}

function eyePlane(value: unknown): boolean {
  return (
    record(value) &&
    point(value.reference) &&
    finite(value.depth) &&
    value.depth > 0 &&
    vector(value.horizontal, eyePlaneTermCount) &&
    vector(value.vertical, eyePlaneTermCount)
  );
}

function screenProjection(value: unknown): boolean {
  return (
    record(value) &&
    eyePlane(value.left) &&
    eyePlane(value.right) &&
    finite(value.maxDisagreement) &&
    value.maxDisagreement > 0
  );
}

function fit(value: unknown): value is GazeCalibration {
  if (!record(value)) return false;
  const { fitError, validationError, eyeMap, motion, screenPlane } = value;
  return (
    value.eyeOrigin === undefined &&
    map(value) &&
    finite(fitError) &&
    fitError >= 0 &&
    (validationError === undefined ||
      (point(validationError) && validationError.x >= 0 && validationError.y >= 0)) &&
    (eyeMap === undefined ||
      (record(eyeMap) &&
        vector(eyeMap.eyeOrigin, eyeFeatureCount) &&
        map(eyeMap, eyeFeatureCount))) &&
    (motion === undefined || headMotion(motion)) &&
    (screenPlane === undefined || screenProjection(screenPlane))
  );
}

function reference(value: unknown): value is HeadReference | null {
  if (value === null) return true;
  return record(value) && point(value.direction) && cameraPose(value.pose);
}

function bounds(value: unknown): value is GazeViewport {
  return (
    record(value) &&
    finite(value.width) &&
    value.width > 0 &&
    finite(value.height) &&
    value.height > 0 &&
    finite(value.left) &&
    finite(value.top) &&
    finite(value.scale) &&
    value.scale > 0
  );
}

function profile(value: unknown): value is GazeProfile {
  return (
    record(value) &&
    fit(value.calibration) &&
    reference(value.reference) &&
    bounds(value.bounds) &&
    Array.isArray(value.offsets) &&
    value.offsets.length === 9 &&
    value.offsets.every((offset) => point(offset) && Math.hypot(offset.x, offset.y) <= 1) &&
    finite(value.confirmations) &&
    Number.isSafeInteger(value.confirmations) &&
    value.confirmations >= 0
  );
}

export const gazeProfiles = {
  read(key: string): GazeProfile | null {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      return record(saved) && saved.key === key && profile(saved.fit) ? saved.fit : null;
    } catch {
      // Storage can be unavailable in temporary profiles. Gaze still works for this session.
      return null;
    }
  },
  write(key: string, fit: GazeProfile): void {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ key, fit }));
    } catch {
      // Keep the current in-memory fit if persisting it fails.
    }
  },
};
