/* global AudioWorkletProcessor, registerProcessor */

class PcmCapture extends AudioWorkletProcessor {
  process(inputs) {
    const mono = inputs[0]?.[0];
    if (mono) this.port.postMessage(mono);
    // Leave the output silent so the microphone never plays back through the speakers.
    return true;
  }
}

registerProcessor("pollux-pcm-capture", PcmCapture);
