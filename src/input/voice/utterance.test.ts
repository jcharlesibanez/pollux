import { expect, it } from "vitest";
import defaults from "../../../defaults/config.json";
import { createUtteranceDetector } from "./utterance";
import { speechSampleRate } from "./wav";

const options = {
  silenceMs: defaults["voice.commands.silence_ms"],
  preRollMs: defaults["voice.commands.pre_roll_ms"],
  minSpeechMs: defaults["voice.commands.min_speech_ms"],
  maxUtteranceMs: defaults["voice.commands.max_utterance_ms"],
  minRms: defaults["voice.commands.min_rms"],
  noiseMultiplier: defaults["voice.commands.noise_multiplier"],
};

function block(durationMs: number, level: number): Float32Array {
  return new Float32Array((speechSampleRate * durationMs) / 1000).fill(level);
}

it("keeps a short pause inside the command and emits once at the configured endpoint", () => {
  const detect = createUtteranceDetector(options);
  expect(detect(block(100, 0.001))).toBeUndefined();
  expect(detect(block(200, 0.02))).toBeUndefined();
  expect(detect(block(120, 0))).toBeUndefined();
  expect(detect(block(170, 0.02))).toBeUndefined();
  expect(detect(block(options.silenceMs - 10, 0))).toBeUndefined();
  expect(detect(block(10, 0))?.length).toBe(block(590 + options.silenceMs, 0).length);
  expect(detect(block(100, 0))).toBeUndefined();
});

it("discards isolated sounds and overlong audio before accepting the next utterance", () => {
  const detect = createUtteranceDetector(options);
  expect(detect(block(20, 0.03))).toBeUndefined();
  expect(detect(block(options.silenceMs, 0))).toBeUndefined();
  expect(detect(block(options.maxUtteranceMs + 10, 0.03))).toBeUndefined();
  expect(detect(block(options.silenceMs, 0))).toBeUndefined();
  expect(detect(block(200, 0.02))).toBeUndefined();
  expect(detect(block(options.silenceMs, 0))).toBeInstanceOf(Float32Array);
});
