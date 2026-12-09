import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import defaults from "../../defaults/config.json";
import { encodeSpeechWav, speechSampleRate, wavHeaderSize } from "../input/voice/wav";
import { availableLoopbackPort, localJson } from "./local-http";

async function whisperPaths() {
  const xdg = process.env["XDG_DATA_HOME"];
  const directory = join(
    xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local", "share"),
    "pollux",
    "whisper",
  );
  const model = resolve(process.env["POLLUX_WHISPER_MODEL"] || join(directory, "ggml-base.en.bin"));
  await access(model, constants.R_OK).catch(() => {
    throw new Error(
      "Local Whisper model missing. Install ggml-base.en.bin in the Pollux data folder or set POLLUX_WHISPER_MODEL.",
    );
  });
  const local = join(
    directory,
    defaults["voice.whisper.command"] + (process.platform === "win32" ? ".exe" : ""),
  );
  const executable =
    process.env["POLLUX_WHISPER_SERVER"] ||
    (await access(local, constants.X_OK).then(
      () => local,
      () => defaults["voice.whisper.command"],
    ));
  return { model, executable };
}

interface WhisperSession {
  closed: Promise<void>;
  transcribe(wav: ArrayBuffer, cancel: AbortSignal, command?: true): Promise<string>;
}

async function startWhisper(cancel: AbortSignal): Promise<WhisperSession> {
  const { model, executable } = await whisperPaths();
  const port = await availableLoopbackPort();
  cancel.throwIfAborted();

  // A private prefix also prevents sending the audio to a different server if the port is taken.
  const prefix = "/" + randomUUID();
  const child = spawn(
    executable,
    ["--host", "127.0.0.1", "--port", String(port), "--request-path", prefix, "-m", model],
    { stdio: "ignore", windowsHide: true },
  );
  const exited = new AbortController();
  let spawnFailed = false;
  child.once("error", () => {
    spawnFailed = true;
    exited.abort();
  });
  const closed = new Promise<void>((done) => {
    child.once("close", () => {
      exited.abort();
      done();
    });
  });
  const stopChild = (): void => {
    if (!exited.signal.aborted) child.kill("SIGKILL");
  };
  cancel.addEventListener("abort", stopChild, { once: true });
  void closed.then(() => cancel.removeEventListener("abort", stopChild));

  const readySignal = AbortSignal.any([
    cancel,
    exited.signal,
    AbortSignal.timeout(defaults["voice.whisper.startup_ms"]),
  ]);
  const responseLimit = defaults["edit.response_chars"] * 4;
  try {
    while (!readySignal.aborted) {
      const health = await localJson(port, prefix + "/health", readySignal, responseLimit).catch(
        () => null,
      );
      if (
        health?.status === 200 &&
        typeof health.value === "object" &&
        health.value &&
        "status" in health.value &&
        health.value.status === "ok"
      )
        break;
      await delay(defaults["voice.whisper.poll_ms"], undefined, { signal: readySignal });
    }
    readySignal.throwIfAborted();
  } catch {
    stopChild();
    await closed;
    cancel.throwIfAborted();
    if (spawnFailed)
      throw new Error("Could not launch whisper-server. Check POLLUX_WHISPER_SERVER or PATH.");
    throw new Error("Whisper did not start. Check the model file and whisper-server version.");
  }

  return {
    closed,
    async transcribe(wav, request, command) {
      const boundary = randomUUID();
      const field = (name: string, value: string) =>
        `\r\n--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}`;
      let fields = field("response_format", "json");
      if (command) {
        // Whisper's encoder uses 50 frames per second and defaults to a 30-second window.
        const duration = (wav.byteLength - wavHeaderSize) / (2 * speechSampleRate);
        const frames = Math.min(1500, Math.max(192, Math.ceil(duration * 50) + 64));
        fields +=
          field("audio_ctx", String(frames)) +
          field("best_of", "1") +
          field("max_context", "0") +
          field("temperature_inc", "0") +
          field("suppress_nst", "true");
      }
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="command.wav"\r\nContent-Type: audio/wav\r\n\r\n`,
        ),
        Buffer.from(wav),
        Buffer.from(fields + `\r\n--${boundary}--\r\n`),
      ]);
      const signal = AbortSignal.any([
        cancel,
        request,
        exited.signal,
        AbortSignal.timeout(defaults["voice.whisper.timeout_ms"]),
      ]);
      try {
        const { value } = await localJson(port, prefix + "/inference", signal, responseLimit, {
          body,
          contentType: `multipart/form-data; boundary=${boundary}`,
        });
        if (
          value &&
          typeof value === "object" &&
          "text" in value &&
          typeof value.text === "string"
        ) {
          return value.text;
        }
      } catch {
        request.throwIfAborted();
        cancel.throwIfAborted();
      }
      throw new Error("Whisper could not transcribe the recording.");
    },
  };
}

export async function transcribe(wav: ArrayBuffer, cancel: AbortSignal): Promise<string> {
  const stop = new AbortController();
  const whisper = await startWhisper(AbortSignal.any([cancel, stop.signal]));
  try {
    return await whisper.transcribe(wav, cancel);
  } finally {
    stop.abort();
    await whisper.closed;
  }
}

export async function warmWhisper(cancel: AbortSignal): Promise<WhisperSession> {
  const whisper = await startWhisper(cancel);
  // Prime the short-audio inference path before opening the microphone.
  await whisper.transcribe(encodeSpeechWav(new Float32Array(speechSampleRate)), cancel, true);
  return whisper;
}
