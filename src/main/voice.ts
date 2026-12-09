import { app, ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import defaults from "../../defaults/config.json";
import type { EditRequest } from "../core/voice-provider";
import { speechSampleRate, wavHeaderSize } from "../input/voice/wav";
import { IpcChannel, type CloudEditStatus } from "../shared/ipc";
import { createCloudKeyStore } from "./cloud-key";
import { proposeEdit } from "./ollama";
import { proposeOpenAIEdit } from "./openai-edit";
import { transcribe, warmWhisper } from "./whisper";

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === "string");
}

function readEditRequest(value: unknown): EditRequest {
  if (
    !value ||
    typeof value !== "object" ||
    !("context" in value) ||
    !("instruction" in value) ||
    typeof value.instruction !== "string" ||
    !value.instruction.trim() ||
    value.instruction.length > defaults["edit.context_chars"]
  ) {
    throw new Error("Invalid edit instruction.");
  }
  const { context, instruction } = value;
  if (
    !context ||
    typeof context !== "object" ||
    !("file" in context) ||
    typeof context.file !== "string" ||
    !context.file ||
    !("language" in context) ||
    typeof context.language !== "string" ||
    !("startLine" in context) ||
    typeof context.startLine !== "number" ||
    !Number.isSafeInteger(context.startLine) ||
    context.startLine < 1 ||
    !("endLine" in context) ||
    typeof context.endLine !== "number" ||
    !Number.isSafeInteger(context.endLine) ||
    !("lines" in context) ||
    !strings(context.lines) ||
    context.lines.length === 0 ||
    context.endLine - context.startLine + 1 !== context.lines.length ||
    !("symbols" in context) ||
    !strings(context.symbols) ||
    context.file.length +
      context.language.length +
      context.lines.join("\n").length +
      context.symbols.join("\n").length >
      defaults["edit.response_chars"]
  ) {
    throw new Error("Invalid edit context.");
  }
  const { file, language, startLine, endLine, lines, symbols } = context;
  const focusLine = "focusLine" in context ? context.focusLine : undefined;
  if (
    focusLine !== undefined &&
    (typeof focusLine !== "number" ||
      !Number.isSafeInteger(focusLine) ||
      focusLine < startLine ||
      focusLine > endLine)
  ) {
    throw new Error("Invalid edit focus line.");
  }
  return {
    instruction,
    context: {
      file,
      language,
      startLine,
      endLine,
      lines,
      symbols,
      ...(focusLine === undefined ? {} : { focusLine }),
    },
  };
}

export function registerVoiceIpc(isTrusted: (event: IpcMainInvokeEvent) => boolean): void {
  const jobs = new Map<WebContents, { id: string; abort: AbortController }>();
  const listeners = new Map<
    WebContents,
    {
      abort: AbortController;
      ready: ReturnType<typeof warmWhisper>;
    }
  >();
  const cloud = new Map<WebContents, { abort: AbortController; key?: string }>();
  const keys = createCloudKeyStore();
  const watched = new WeakSet<WebContents>();

  function disableCloud(contents: WebContents): void {
    cloud.get(contents)?.abort.abort();
    cloud.delete(contents);
  }

  function stopListening(contents: WebContents): void {
    listeners.get(contents)?.abort.abort();
    listeners.delete(contents);
  }

  function watch(contents: WebContents): void {
    if (watched.has(contents)) return;
    watched.add(contents);
    const reset = (): void => {
      jobs.get(contents)?.abort.abort();
      stopListening(contents);
      disableCloud(contents);
    };
    contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) reset();
    });
    contents.on("render-process-gone", reset);
    contents.once("destroyed", reset);
  }

  ipcMain.handle(IpcChannel.setCommandListening, async (event, enabled: unknown) => {
    if (!isTrusted(event) || typeof enabled !== "boolean") {
      throw new Error("Invalid voice listening request.");
    }
    const contents = event.sender;
    if (!enabled) return stopListening(contents);
    const previous = listeners.get(contents);
    if (previous) {
      await previous.ready;
      return;
    }
    watch(contents);
    const abort = new AbortController();
    const ready = warmWhisper(abort.signal);
    listeners.set(contents, { abort, ready });
    try {
      await ready;
    } catch (error) {
      if (listeners.get(contents)?.abort === abort) stopListening(contents);
      throw error;
    }
  });

  function status(contents: WebContents): CloudEditStatus {
    return { configured: keys.configured(), enabled: Boolean(cloud.get(contents)?.key) };
  }

  ipcMain.handle(IpcChannel.cloudEditStatus, (event) => {
    if (!isTrusted(event)) throw new Error("Invalid cloud edit settings request.");
    return status(event.sender);
  });
  ipcMain.handle(IpcChannel.setCloudEditsEnabled, async (event, enabled: unknown) => {
    if (!isTrusted(event) || typeof enabled !== "boolean") {
      throw new Error("Invalid cloud edit settings request.");
    }
    const contents = event.sender;
    if (!enabled) {
      disableCloud(contents);
      return status(contents);
    }
    if (cloud.has(contents)) return status(contents);
    watch(contents);
    const permit: { abort: AbortController; key?: string } = { abort: new AbortController() };
    cloud.set(contents, permit);
    try {
      const key = await keys.unlock(permit.abort.signal);
      permit.abort.signal.throwIfAborted();
      permit.key = key;
      return status(contents);
    } catch (error) {
      if (cloud.get(contents) === permit) disableCloud(contents);
      throw error;
    }
  });

  function register(
    channel: string,
    handle: (
      payload: unknown,
      signal: AbortSignal,
      contents: WebContents,
      command: unknown,
    ) => Promise<string>,
  ): void {
    ipcMain.handle(channel, async (event, id: unknown, payload: unknown, command: unknown) => {
      if (!isTrusted(event) || typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) {
        throw new Error("Invalid voice request.");
      }
      const contents = event.sender;
      const previous = jobs.get(contents);
      if (previous && !previous.abort.signal.aborted) {
        throw new Error("A voice request is already running.");
      }
      watch(contents);
      const abort = new AbortController();
      jobs.set(contents, { id, abort });
      try {
        return await handle(payload, abort.signal, contents, command);
      } finally {
        if (jobs.get(contents)?.abort === abort) jobs.delete(contents);
      }
    });
  }

  register(IpcChannel.transcribe, async (wav, signal, contents, command) => {
    // Only bounded 16 kHz mono PCM WAV recordings are accepted from the renderer.
    const maxMs =
      command === true
        ? defaults["voice.commands.max_utterance_ms"]
        : defaults["voice.max_recording_ms"];
    const maxBytes = wavHeaderSize + (2 * speechSampleRate * maxMs) / 1000;
    if (
      !(wav instanceof ArrayBuffer) ||
      wav.byteLength <= wavHeaderSize ||
      wav.byteLength > maxBytes
    ) {
      throw new Error("Invalid or empty microphone recording.");
    }
    const header = new DataView(wav);
    if (
      header.getUint32(0) !== 0x52494646 ||
      header.getUint32(8) !== 0x57415645 ||
      header.getUint32(24, true) !== speechSampleRate ||
      header.getUint16(20, true) !== 1 ||
      header.getUint16(22, true) !== 1 ||
      header.getUint16(34, true) !== 16 ||
      header.getUint32(40, true) !== wav.byteLength - wavHeaderSize
    ) {
      throw new Error("Expected a 16 kHz mono PCM WAV recording.");
    }
    if (command !== true) return transcribe(wav, signal);
    const listening = listeners.get(contents);
    if (!listening) throw new Error("Voice commands are paused.");
    const whisper = await listening.ready;
    return whisper.transcribe(wav, signal, true);
  });
  register(IpcChannel.proposeEdit, (payload, signal) =>
    proposeEdit(readEditRequest(payload), signal),
  );
  register(IpcChannel.proposeCloudEdit, async (payload, signal, contents) => {
    const permit = cloud.get(contents);
    if (!permit?.key) throw new Error("Cloud edits are disabled for this window.");
    const request = readEditRequest(payload);
    if (request.context.lines.join("\n").length > defaults["edit.context_chars"]) {
      throw new Error("The code region exceeds the cloud edit size limit.");
    }
    return proposeOpenAIEdit(request, permit.key, AbortSignal.any([signal, permit.abort.signal]));
  });
  ipcMain.handle(IpcChannel.cancelVoiceJob, (event, id: unknown) => {
    if (!isTrusted(event)) throw new Error("Invalid voice cancellation request.");
    const job = jobs.get(event.sender);
    if (job && job.id === id) job.abort.abort();
  });
  app.on("before-quit", () => {
    for (const job of jobs.values()) job.abort.abort();
    for (const contents of listeners.keys()) stopListening(contents);
    for (const contents of cloud.keys()) disableCloud(contents);
  });
}
