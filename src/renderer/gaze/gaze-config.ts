import { ConfigError, type ConfigStore } from "../../core/config";
import type { PolluxConfig } from "../runtime";

export function readGazeConfig(config: ConfigStore<PolluxConfig>) {
  const calibration = {
    inset: config.get("gaze.calibration.inset"),
    settleMs: config.get("gaze.calibration.settle_ms"),
    sampleMs: config.get("gaze.calibration.sample_ms"),
    minSamples: config.get("gaze.calibration.min_samples"),
    minSpread: config.get("gaze.calibration.min_spread"),
    maxFitError: config.get("gaze.calibration.max_fit_error"),
    maxJitter: config.get("gaze.calibration.max_jitter"),
    curvePenalty: config.get("gaze.calibration.curve_penalty"),
    eyePenalty: config.get("gaze.calibration.eye_penalty"),
    motionSampleMs: config.get("gaze.calibration.motion_sample_ms"),
    motionPenalty: config.get("gaze.calibration.motion_penalty"),
    minDepthSpan: config.get("gaze.calibration.min_depth_span"),
    maxGapMs: config.get("gaze.max_frame_gap_ms"),
  };
  if (calibration.inset <= 0 || calibration.inset >= 0.5) {
    throw new ConfigError('"gaze.calibration.inset" must be between 0 and 0.5.');
  }
  if (
    calibration.settleMs < 0 ||
    calibration.sampleMs <= 0 ||
    !Number.isInteger(calibration.minSamples) ||
    calibration.minSamples < 1 ||
    calibration.minSpread <= 0 ||
    calibration.maxFitError <= 0 ||
    calibration.maxJitter <= 0 ||
    calibration.curvePenalty < 0 ||
    calibration.eyePenalty < 0 ||
    calibration.motionSampleMs < 0 ||
    calibration.motionPenalty <= 0 ||
    calibration.minDepthSpan <= 0 ||
    calibration.maxGapMs <= 0
  ) {
    throw new ConfigError("Invalid gaze calibration sampling or fit settings.");
  }
  const smoothing = {
    minCutoffHz: config.get("gaze.smoothing.min_cutoff_hz"),
    beta: config.get("gaze.smoothing.beta"),
    derivativeCutoffHz: config.get("gaze.smoothing.derivative_cutoff_hz"),
  };
  if (smoothing.minCutoffHz <= 0 || smoothing.derivativeCutoffHz <= 0 || smoothing.beta < 0) {
    throw new ConfigError("Gaze filter cutoffs must be positive and beta must be nonnegative.");
  }
  const eyeHold = {
    closeThreshold: config.get("gestures.eye_hold.close_threshold"),
    openThreshold: config.get("gestures.eye_hold.open_threshold"),
    holdMs: config.get("gestures.eye_hold.hold_ms"),
    cooldownMs: config.get("gestures.eye_hold.cooldown_ms"),
  };
  if (
    eyeHold.openThreshold < 0 ||
    eyeHold.closeThreshold > 1 ||
    eyeHold.openThreshold >= eyeHold.closeThreshold
  ) {
    throw new ConfigError("Eye hold thresholds must increase from open to close within 0–1.");
  }
  if (eyeHold.holdMs <= 0 || eyeHold.cooldownMs < 0) {
    throw new ConfigError("Eye hold duration must be positive and cooldown must be nonnegative.");
  }
  const doubleBlink = {
    closeThreshold: config.get("gestures.double_blink.close_threshold") || eyeHold.closeThreshold,
    minClosedMs: config.get("gestures.double_blink.min_closed_ms"),
    maxBlinkMs: config.get("gestures.double_blink.max_blink_ms"),
    maxOpenMs: config.get("gestures.double_blink.max_open_ms"),
  };
  if (doubleBlink.closeThreshold <= eyeHold.openThreshold || doubleBlink.closeThreshold > 1) {
    throw new ConfigError(
      '"gestures.double_blink.close_threshold" must be 0 to inherit or greater than the eye-open threshold and at most 1.',
    );
  }
  if (
    doubleBlink.minClosedMs <= 0 ||
    doubleBlink.maxBlinkMs <= doubleBlink.minClosedMs ||
    doubleBlink.maxOpenMs <= 0
  ) {
    throw new ConfigError("Invalid double blink durations.");
  }
  const headPoseWeight = config.get("gaze.head_pose_weight");
  if (headPoseWeight < 0) throw new ConfigError('"gaze.head_pose_weight" must be nonnegative.');
  const blinkSettleMs = config.get("gaze.blink_settle_ms");
  if (blinkSettleMs < 0) throw new ConfigError('"gaze.blink_settle_ms" must be nonnegative.');
  const learning = {
    enabled: config.get("gaze.learning.enabled"),
    maxOffset: config.get("gaze.learning.max_offset"),
    maxError: config.get("gaze.learning.max_error"),
    practiceGain: config.get("gaze.learning.practice_gain"),
    buttonGain: config.get("gaze.learning.button_gain"),
  };
  if (
    learning.maxOffset < 0 ||
    learning.maxOffset > 1 ||
    learning.maxError <= 0 ||
    [learning.practiceGain, learning.buttonGain].some((gain) => gain < 0 || gain > 1)
  ) {
    throw new ConfigError("Invalid gaze learning bounds or rates.");
  }
  return { calibration, smoothing, eyeHold, doubleBlink, headPoseWeight, blinkSettleMs, learning };
}
