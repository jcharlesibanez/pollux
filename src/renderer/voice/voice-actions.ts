import type { Dispose } from "../../core/dispose";
import { createProviderRegistry } from "../../core/providers";
import type {
  EditContext,
  EditRequest,
  ModelRouter,
  SpeechCapture,
  SpeechProvider,
} from "../../core/voice-provider";
import { lineContext, prepareEdit, type PreparedEdit } from "../../llm/edit";
import { initialEditRoute, type ModelRoute } from "../../llm/model-router";
import type { CloudEditStatus } from "../../shared/ipc";
import { registerDwellTargets } from "../gaze/dwell-targets";
import type { Runtime } from "../runtime";
import { createStore } from "../store";
import type { VoiceCommandState } from "./voice-command-actions";

export interface EditProposal {
  id: string;
  file: string;
  language: string;
  before: string;
  after: string;
  startLine: number;
  instruction: string;
  route: ModelRoute;
}

type ActivePhase = "starting" | "recording" | "transcribing";
type VoiceRegion = Pick<EditContext, "file" | "startLine" | "endLine"> & { fromGaze: boolean };

export type VoiceState =
  | { phase: "idle" }
  | { phase: ActivePhase; region: VoiceRegion | null }
  | { phase: "generating"; region: VoiceRegion | null; route: ModelRoute }
  | { phase: "review"; proposal: EditProposal };

export function createVoiceRuntime() {
  return {
    state: createStore<VoiceState>({ phase: "idle" }),
    commands: createStore<VoiceCommandState>({ phase: "off", error: null }),
    cloud: createStore<CloudEditStatus>({ configured: false, enabled: false }),
    speech: createProviderRegistry<SpeechProvider>(),
    models: createProviderRegistry<ModelRouter>(),
  };
}

export type VoiceRuntime = ReturnType<typeof createVoiceRuntime>;

export interface VoiceDocument {
  file: string;
  language: string;
  lines: string[];
  cursor: number;
  eol: string;
  before: string;
  isCurrent(): boolean;
  apply(edit: PreparedEdit): void;
  undo(): void | Promise<void>;
}

// The review target passes this only when dwell is followed by a fresh, locked double blink.
export const gestureApproval = Symbol("edit review gesture");

export function registerVoiceActions(
  {
    actions,
    bus,
    config,
    gaze,
    voice,
    report,
    run,
  }: Pick<Runtime, "actions" | "bus" | "config" | "gaze" | "voice" | "report" | "run">,
  {
    snapshot,
    hasFocus,
    lineAt,
    recordingControl,
  }: {
    snapshot: () => VoiceDocument | null;
    hasFocus: () => boolean;
    lineAt: (x: number, y: number) => number | null;
    recordingControl?: (text: string) => Dispose | undefined;
  },
): Dispose {
  const { state, speech, models, cloud } = voice;

  interface Session {
    document: VoiceDocument;
    context: EditContext | null;
    maxLines: number;
    maxChars: number;
    capture: SpeechCapture | null;
    cancelModel?: Dispose;
    timer?: ReturnType<typeof setTimeout>;
    edit?: PreparedEdit;
  }

  let active: Session | null = null;
  let previous: { document: VoiceDocument; instruction: string; context: EditContext } | null =
    null;
  let candidate: { scope: EditContext; line: number; last: number } | null = null;
  let nextId = 0;

  function readyForVoice(): boolean {
    const { camera, calibration } = gaze.state.get();
    return hasFocus() && camera === "on" && calibration.status === "calibrated";
  }

  function contextAt(session: Session, line: number): EditContext | null {
    const { file, language, lines } = session.document;
    return lineContext(file, language, lines, line, session.maxLines, session.maxChars);
  }

  function contains(scope: EditContext | null, line: number): boolean {
    return scope !== null && line >= scope.startLine && line <= scope.endLine;
  }

  function regionOf({ context }: Session): VoiceRegion | null {
    return (
      context && {
        file: context.file,
        startLine: context.startLine,
        endLine: context.endLine,
        fromGaze: context.focusLine !== undefined,
      }
    );
  }

  function publish(phase: ActivePhase, session: Session): void {
    state.update(() => ({ phase, region: regionOf(session) }));
  }

  function close(disposition: "edit.rejected" | "edit.accepted" = "edit.rejected"): void {
    const session = active;
    if (!session) return;
    const current = state.get();
    active = null;
    candidate = null;
    gazeTarget.reset();
    clearTimeout(session.timer);
    session.capture?.cancel();
    session.cancelModel?.();
    state.update(() => ({ phase: "idle" }));
    if (current.phase === "review") {
      bus.emit({ type: disposition, editId: current.proposal.id, t: performance.now() });
    }
  }

  function fail(session: Session, error: unknown): void {
    if (session !== active) return;
    close();
    report(error);
  }

  async function finish(session: Session): Promise<void> {
    if (session !== active || state.get().phase !== "recording" || !session.capture) return;
    clearTimeout(session.timer);
    try {
      // finish() releases the audio track synchronously before starting transcription.
      const transcript = session.capture.finish();
      candidate = null;
      gazeTarget.reset();
      publish("transcribing", session);
      const text = (await transcript).trim();
      if (active !== session) return;
      session.capture = null;
      if (!text) throw new Error("No speech was transcribed.");
      bus.emit({ type: "voice", text, final: true, t: performance.now() });
    } catch (error) {
      fail(session, error);
    }
  }

  function cloudModel(): ModelRouter | undefined {
    return cloud.get().enabled ? models.current("model.cloud") : undefined;
  }

  async function propose(
    session: Session,
    request: EditRequest,
    route: ModelRoute,
    rejectedId?: string,
  ): Promise<void> {
    try {
      state.update(() => ({ phase: "generating", region: regionOf(session), route }));
      if (rejectedId) bus.emit({ type: "edit.rejected", editId: rejectedId, t: performance.now() });
      if (session !== active) return;
      if (!session.document.isCurrent()) {
        close();
        return;
      }
      const model = route === "cloud" ? cloudModel() : models.current("model");
      if (!model) throw new Error(`No ${route} model provider is enabled.`);
      const retries = route === "local" ? config.get("edit.validation_retries") : 0;
      if (!Number.isSafeInteger(retries) || retries < 0) {
        throw new Error("Edit validation retries must be a nonnegative integer.");
      }
      const { before, eol, file, language } = session.document;
      let edit: PreparedEdit;
      for (let attempt = 0; ; attempt++) {
        const pending = model.propose(request);
        session.cancelModel = pending.cancel;
        const response = await pending.result;
        if (session !== active) return;
        delete session.cancelModel;
        if (!session.document.isCurrent()) {
          close();
          return;
        }
        try {
          edit = prepareEdit(
            response,
            before,
            eol,
            request.context,
            config.get("edit.response_chars"),
          );
          break;
        } catch (error) {
          if (attempt < retries) continue;
          if (route === "local" && cloudModel()) return propose(session, request, "cloud");
          throw error;
        }
      }
      session.edit = edit;
      const id = `edit-${performance.now()}-${++nextId}`;
      state.update(() => ({
        phase: "review",
        proposal: {
          id,
          file,
          language,
          before: edit.before,
          after: edit.after,
          startLine: edit.startLine,
          instruction: request.instruction,
          route,
        },
      }));
      bus.emit({ type: "edit.proposed", editId: id, t: performance.now() });
    } catch (error) {
      fail(session, error);
    }
  }

  async function generate(session: Session, text: string): Promise<void> {
    if (!session.document.isCurrent()) {
      close();
      return;
    }
    try {
      const command = text.toLowerCase().replace(/[.!?]+$/, "");
      if (command === config.get("voice.undo_phrase").toLowerCase()) {
        close();
        run("edit.undo");
        return;
      }
      let instruction = text;
      if (command === config.get("voice.retry_phrase").toLowerCase()) {
        if (!previous?.document.isCurrent())
          throw new Error("There is no recent edit to retry for this file.");
        instruction = previous.instruction;
        session.context = previous.context;
      }
      const context = session.context;
      if (!context) throw new Error("Select a code region with gaze. The cursor line is too long.");
      previous = { document: session.document, instruction, context };
      const request = { instruction, context };
      const route = initialEditRoute(
        request,
        Boolean(cloudModel()),
        config.get("edit.cloud.local_max_lines"),
        config.get("edit.cloud.route_terms"),
      );
      return propose(session, request, route);
    } catch (error) {
      fail(session, error);
    }
  }

  const gazeTarget = registerDwellTargets(
    { bus, config, gaze },
    {
      available: () =>
        state.get().phase === "recording" &&
        readyForVoice() &&
        active?.document.isCurrent() === true,
      targetAt(x, y, t) {
        if (!active) return null;
        const line = lineAt(x, y);
        if (
          line === null ||
          (active.context?.focusLine !== undefined && contains(active.context, line))
        ) {
          candidate = null;
          return null;
        }
        // The entire bounded region is a dwell target so normal gaze drift between lines is safe.
        if (
          !candidate ||
          !contains(candidate.scope, line) ||
          t - candidate.last > config.get("gaze.max_frame_gap_ms")
        ) {
          const scope = contextAt(active, line);
          candidate = scope ? { scope, line, last: t } : null;
        }
        if (!candidate) return null;
        candidate.last = t;
        return `editor:region:${candidate.scope.startLine}:${candidate.scope.endLine}`;
      },
      highlight(targetId) {
        if (targetId !== null && candidate) {
          const action = config.get("edit.context.dwell_action");
          if (action) run(action, { line: candidate.line });
        }
      },
    },
  );

  const disposals = [
    actions.register("voice.toggle", async () => {
      if (!readyForVoice()) return;
      const current = state.get();
      if (active && current.phase === "recording") return finish(active);
      if (current.phase !== "idle" && current.phase !== "review") return;
      const document = snapshot();
      if (!document) return;
      const provider = speech.current("speech");
      if (!provider) throw new Error("No local speech provider is registered.");
      const maxLines = config.get("edit.context_lines");
      const maxChars = config.get("edit.context_chars");
      const maxMs = config.get("voice.max_recording_ms");
      const startupMs = config.get("voice.microphone.startup_ms");
      if (
        ![maxLines, maxChars, maxMs, startupMs].every(
          (value) => Number.isSafeInteger(value) && value > 0,
        )
      ) {
        throw new Error("Voice and edit limits must be positive integers.");
      }
      close();
      const session: Session = { document, context: null, maxLines, maxChars, capture: null };
      session.context = contextAt(session, document.cursor);
      active = session;
      run("gaze.clutch.release");
      publish("starting", session);
      session.timer = setTimeout(
        () => fail(session, new Error("The microphone did not start.")),
        startupMs,
      );
      try {
        session.capture = provider.start(
          (error) => fail(session, error),
          voice.commands.get().phase === "edit" && recordingControl
            ? (text) =>
                recordingControl(text)
                  ? () => bus.emit({ type: "voice", text, final: true, t: performance.now() })
                  : undefined
            : undefined,
        );
        if (active !== session) {
          session.capture.cancel();
          return;
        }
        await session.capture.ready;
        if (active !== session) return;
        clearTimeout(session.timer);
        publish("recording", session);
        session.timer = setTimeout(() => void finish(session), maxMs);
      } catch (error) {
        fail(session, error);
      }
    }),
    actions.register("edit.context.select", ({ args: { line } }) => {
      if (
        typeof line !== "number" ||
        !active ||
        state.get().phase !== "recording" ||
        !readyForVoice() ||
        !active.document.isCurrent()
      )
        return;
      const context = contextAt(active, line);
      if (!context) return;
      active.context = { ...context, focusLine: line };
      publish("recording", active);
    }),
    actions.register("voice.cancel", () => close()),
    actions.register("edit.reject", () => {
      const current = state.get();
      const session = active;
      if (current.phase !== "review" || !session) return;
      const { route, instruction, id } = current.proposal;
      if (route === "local" && session.context && session.document.isCurrent() && cloudModel()) {
        delete session.edit;
        return propose(session, { instruction, context: session.context }, "cloud", id);
      }
      close();
    }),
    actions.register("edit.accept", ({ args }) => {
      const { editId, approval } = args;
      const current = state.get();
      if (
        approval !== gestureApproval ||
        current.phase !== "review" ||
        editId !== current.proposal.id ||
        !active?.edit ||
        !readyForVoice()
      )
        return;
      if (!active.document.isCurrent()) {
        close();
        throw new Error("The file changed during review. Record a new instruction.");
      }
      active.document.apply(active.edit);
      close("edit.accepted");
    }),
    actions.register("edit.undo", () => {
      if (state.get().phase === "idle") return snapshot()?.undo();
    }),
    bus.on("voice", ({ text, final }) => {
      if (!active || !final) return;
      const { phase } = state.get();
      if (phase === "recording" && voice.commands.get().phase === "edit")
        recordingControl?.(text)?.();
      if (phase === "transcribing") void generate(active, text);
    }),
    gaze.state.subscribe(() => {
      if (active && !readyForVoice()) close();
    }),
    cloud.subscribe(() => {
      const current = state.get();
      if (!cloud.get().enabled && current.phase === "generating" && current.route === "cloud") {
        close();
      }
    }),
  ];

  return () => {
    close();
    gazeTarget.dispose();
    for (const dispose of disposals) dispose();
  };
}
