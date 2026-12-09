import { speechSampleRate } from "./wav";

export interface UtteranceOptions {
  silenceMs: number;
  preRollMs: number;
  minSpeechMs: number;
  maxUtteranceMs: number;
  minRms: number;
  noiseMultiplier: number;
}

/** Segment the microphone stream without waiting for the decoder to detect silence. */
export function createUtteranceDetector(options: UtteranceOptions) {
  const samplesAt = (ms: number) => (ms * speechSampleRate) / 1000;
  const silence = samplesAt(options.silenceMs);
  const preRollLimit = samplesAt(options.preRollMs);
  const minSpeech = samplesAt(options.minSpeechMs);
  const maxLength = samplesAt(options.maxUtteranceMs);
  const preRoll: Float32Array[] = [];
  let preRollSize = 0;
  let utterance: Float32Array[] = [];
  let length = 0;
  let speech = 0;
  let quiet = 0;
  let noise = options.minRms / options.noiseMultiplier;

  function addPreRoll(samples: Float32Array): void {
    const recent = samples.subarray(Math.max(0, samples.length - preRollLimit));
    preRoll.push(recent);
    preRollSize += recent.length;
    while (preRollSize > preRollLimit && preRoll.length > 1) {
      preRollSize -= preRoll.shift()?.length ?? 0;
    }
  }

  return (samples: Float32Array): Float32Array | undefined => {
    let energy = 0;
    for (const sample of samples) energy += sample * sample;
    const rms = Math.sqrt(energy / samples.length);
    const voiced = rms >= Math.max(options.minRms, noise * options.noiseMultiplier);

    if (length === 0 && !voiced) {
      noise += (rms - noise) * Math.min(1, samples.length / preRollLimit);
      addPreRoll(samples);
      return;
    }
    if (length === 0) {
      utterance = preRoll.splice(0);
      length = preRollSize;
      preRollSize = 0;
    }

    length += samples.length;
    if (length <= maxLength) utterance.push(samples);
    else {
      utterance = [];
      // Let steady ambient noise settle back below the gate after rejecting a long segment.
      noise += (rms - noise) * Math.min(1, samples.length / silence);
    }
    if (voiced) {
      speech += samples.length;
      quiet = 0;
    } else quiet += samples.length;
    if (quiet < silence) return;

    let completed: Float32Array | undefined;
    if (speech >= minSpeech && length <= maxLength) {
      completed = new Float32Array(length);
      let offset = 0;
      for (const chunk of utterance) {
        completed.set(chunk, offset);
        offset += chunk.length;
      }
    }
    utterance = [];
    length = speech = quiet = 0;
    addPreRoll(samples);
    return completed;
  };
}
