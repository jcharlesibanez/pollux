import defaults from "../../../defaults/config.json";
import type { ModelRouter, SpeechProvider } from "../../core/voice-provider";
import { createUtteranceDetector, type UtteranceOptions } from "../../input/voice/utterance";
import { encodeSpeechWav, speechSampleRate } from "../../input/voice/wav";
import type { PolluxBridge } from "../../shared/ipc";
import type { Runtime } from "../runtime";
import workletUrl from "./pcm-capture.js?worker&url";

export function createLocalModelRouter(bridge: PolluxBridge["voice"]): ModelRouter {
  return createModelProvider(bridge, "proposeEdit");
}

export function createCloudModelProvider(bridge: PolluxBridge["voice"]): ModelRouter {
  return createModelProvider(bridge, "proposeCloudEdit");
}

function createModelProvider(
  bridge: PolluxBridge["voice"],
  method: "proposeEdit" | "proposeCloudEdit",
): ModelRouter {
  return {
    propose(request) {
      const id = crypto.randomUUID();
      return {
        result: bridge[method](id, request),
        cancel: () => void bridge.cancel(id).catch(() => {}),
      };
    },
  };
}

export function createLocalSpeechProvider(
  bridge: PolluxBridge["voice"],
  config: Runtime["config"],
): SpeechProvider {
  return {
    start(onError, recordingControl) {
      const id = crypto.randomUUID();
      const samples = new Float32Array(
        Math.floor((speechSampleRate * config.get("voice.max_recording_ms")) / 1000),
      );
      let sampleCount = 0;
      let stopped = false;
      const detector = recordingControl
        ? createUtteranceDetector(readUtteranceOptions(config))
        : undefined;
      const controls =
        recordingControl &&
        startRecognition(
          bridge,
          (text, start) => {
            const activate = recordingControl(text);
            if (!activate) return;
            // The UI instruction ends the capture. Keep the speech that preceded that utterance.
            sampleCount = start;
            activate();
          },
          onError,
        );
      void controls?.ready.catch(onError);
      const microphone = startMicrophone(
        bridge,
        (data) => {
          const next = data.subarray(0, samples.length - sampleCount);
          samples.set(next, sampleCount);
          sampleCount += next.length;
          const utterance = next.length ? detector?.(next) : undefined;
          if (utterance) controls?.submit(utterance, sampleCount - utterance.length);
        },
        onError,
      );

      return {
        ready: microphone.ready,
        async finish() {
          if (stopped) throw new Error("The microphone is no longer recording.");
          stopped = true;
          microphone.stop();
          controls?.stop();
          if (sampleCount === 0) throw new Error("No microphone audio was captured.");
          return bridge.transcribe(id, encodeSpeechWav(samples.subarray(0, sampleCount)));
        },
        cancel() {
          stopped = true;
          microphone.stop();
          controls?.stop();
          void bridge.cancel(id).catch(() => {});
        },
      };
    },
    listen(onTranscript, onError) {
      const detect = createUtteranceDetector(readUtteranceOptions(config));
      let microphone: ReturnType<typeof startMicrophone> | undefined;
      const recognition = startRecognition(bridge, onTranscript, onError);
      let stopped = false;

      const ready = (async () => {
        await recognition.ready;
        if (stopped) return;
        microphone = startMicrophone(
          bridge,
          (data) => {
            const utterance = detect(data);
            if (utterance) recognition.submit(utterance, 0);
          },
          onError,
        );
        await microphone.ready;
      })();

      return {
        ready,
        stop() {
          if (stopped) return;
          stopped = true;
          microphone?.stop();
          recognition.stop();
        },
      };
    },
  };
}

function startRecognition(
  bridge: PolluxBridge["voice"],
  onTranscript: (text: string, start: number) => void,
  onError: (error: unknown) => void,
) {
  const ready = bridge.setCommandListening(true);
  let stopped = false;
  let busy = false;
  let job: string | undefined;
  let waiting: { samples: Float32Array; start: number } | undefined;

  async function recognize(samples: Float32Array, start: number): Promise<void> {
    busy = true;
    try {
      await ready;
      if (stopped) return;
      job = crypto.randomUUID();
      const text = (await bridge.transcribe(job, encodeSpeechWav(samples), true)).trim();
      if (!stopped && text) onTranscript(text, Math.max(0, start));
    } catch (error) {
      if (!stopped) onError(error);
    } finally {
      busy = false;
      job = undefined;
      const next = waiting;
      waiting = undefined;
      if (!stopped && next) void recognize(next.samples, next.start);
    }
  }

  return {
    ready,
    submit(samples: Float32Array, start: number) {
      if (stopped) return;
      if (busy) waiting = { samples, start };
      else void recognize(samples, start);
    },
    stop() {
      stopped = true;
      waiting = undefined;
      if (job) void bridge.cancel(job).catch(() => {});
      void bridge.setCommandListening(false).catch(() => {});
    },
  };
}

function readUtteranceOptions(config: Runtime["config"]): UtteranceOptions {
  const options = {
    silenceMs: config.get("voice.commands.silence_ms"),
    preRollMs: config.get("voice.commands.pre_roll_ms"),
    minSpeechMs: config.get("voice.commands.min_speech_ms"),
    maxUtteranceMs: config.get("voice.commands.max_utterance_ms"),
    minRms: config.get("voice.commands.min_rms"),
    noiseMultiplier: config.get("voice.commands.noise_multiplier"),
  };
  const { silenceMs, preRollMs, minSpeechMs, maxUtteranceMs, minRms, noiseMultiplier } = options;
  if (
    ![silenceMs, preRollMs, minSpeechMs, maxUtteranceMs].every(
      (ms) => Number.isSafeInteger(ms) && ms > 0,
    ) ||
    silenceMs + preRollMs + minSpeechMs >= maxUtteranceMs ||
    maxUtteranceMs > defaults["voice.commands.max_utterance_ms"] ||
    !(minRms > 0 && minRms < 1 && noiseMultiplier > 1)
  )
    throw new Error("Invalid voice command microphone settings.");
  return options;
}

function startMicrophone(
  bridge: PolluxBridge["voice"],
  onSamples: (samples: Float32Array) => void,
  onError: (error: unknown) => void,
) {
  let armed = false;
  let stopped = false;
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let worklet: AudioWorkletNode | undefined;

  function disarm(): void {
    if (!armed) return;
    armed = false;
    void bridge.setMicrophoneEnabled(false).catch(() => {});
  }

  function stop(): void {
    if (stopped) return;
    stopped = true;
    disarm();
    for (const track of stream?.getTracks() ?? []) track.stop();
    worklet?.port.close();
    worklet?.disconnect();
    if (context) void context.close().catch(() => {});
  }

  const ready = (async () => {
    try {
      armed = true;
      await bridge.setMicrophoneEnabled(true);
      if (stopped) return;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1 },
          video: false,
        });
      } finally {
        disarm();
      }
      if (stopped) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      for (const track of stream.getAudioTracks()) {
        track.addEventListener("ended", () => {
          if (!stopped) onError(new Error("The microphone was disconnected."));
        });
      }
      context = new AudioContext({ sampleRate: speechSampleRate });
      await context.audioWorklet.addModule(workletUrl);
      if (stopped) return;
      worklet = new AudioWorkletNode(context, "pollux-pcm-capture", {
        channelCount: 1,
        channelCountMode: "explicit",
      });
      worklet.onprocessorerror = () => {
        if (!stopped) onError(new Error("Microphone processing stopped."));
      };
      worklet.port.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (!stopped && data instanceof Float32Array) onSamples(data);
      };
      context.createMediaStreamSource(stream).connect(worklet).connect(context.destination);
      await context.resume();
    } catch {
      if (stopped) return;
      stop();
      throw new Error("Could not start the microphone. Check device access and permissions.");
    }
  })();
  return { ready, stop };
}
