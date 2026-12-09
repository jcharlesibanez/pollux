export const speechSampleRate = 16000;
export const wavHeaderSize = 44;

/** A mono 16-bit PCM WAV, which Whisper can read directly from memory. */
export function encodeSpeechWav(samples: Float32Array): ArrayBuffer {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(wavHeaderSize + dataBytes);
  const header = new DataView(buffer);
  header.setUint32(0, 0x52494646); // RIFF
  header.setUint32(4, buffer.byteLength - 8, true);
  header.setUint32(8, 0x57415645); // WAVE
  header.setUint32(12, 0x666d7420); // fmt
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, speechSampleRate, true);
  header.setUint32(28, speechSampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(36, 0x64617461); // data
  header.setUint32(40, dataBytes, true);
  for (let index = 0; index < samples.length; index++) {
    const value = Math.max(-1, Math.min(1, samples[index] ?? 0));
    header.setInt16(
      wavHeaderSize + index * 2,
      Math.round(value * (value < 0 ? 32768 : 32767)),
      true,
    );
  }
  return buffer;
}
