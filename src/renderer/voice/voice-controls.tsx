import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { FeedbackControls } from "../feedback/feedback-controls";
import { monaco } from "../editor/monaco";
import { editorFontOptions, editorThemeName } from "../editor/monaco-theme";
import { registerDwellTargets } from "../gaze/dwell-targets";
import { GazeDot } from "../gaze/gaze-dot";
import type { Runtime } from "../runtime";
import { useConfigValue, useStore } from "../store";
import { gestureApproval, type EditProposal } from "./voice-actions";

function useVoiceTargets(runtime: Runtime, version: string, confirm: (id: string) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const confirmTarget = useEffectEvent(confirm);

  useLayoutEffect(() => {
    const region = ref.current;
    if (!region) return;
    const targets = registerDwellTargets(runtime, {
      targetAt(x, y) {
        const target = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-voice-target]");
        if (!target || !region.contains(target) || target.matches(":disabled")) return null;
        return target.dataset.voiceTarget ?? null;
      },
      available: () =>
        document.hasFocus() && !runtime.lineJump.get() && !runtime.folderPicker.get(),
      highlight: setHighlighted,
      confirm: (id) => confirmTarget(id),
    });
    const clearJumpDwell = runtime.lineJump.subscribe(targets.reset);
    const clearFolderDwell = runtime.folderPicker.subscribe(targets.reset);
    window.addEventListener("blur", targets.reset);
    return () => {
      window.removeEventListener("blur", targets.reset);
      clearJumpDwell();
      clearFolderDwell();
      targets.dispose();
    };
  }, [runtime, version]);

  return { ref, highlighted };
}

export function VoiceControls({ runtime }: { runtime: Runtime }) {
  const { camera, calibration } = useStore(runtime.gaze.state);
  const state = useStore(runtime.voice.state);
  const cloud = useStore(runtime.voice.cloud);
  const retry = useConfigValue(runtime.config, "voice.retry_phrase");
  const clutch = useConfigValue(runtime.config, "voice.clutch.action");
  const toggleCloud = useConfigValue(runtime.config, "edit.cloud.toggle.action");
  const { ref, highlighted } = useVoiceTargets(runtime, `${state.phase}:${cloud.enabled}`, (id) => {
    if (id === "voice-clutch" && clutch) runtime.run(clutch);
    if (id === "edit-cloud" && toggleCloud) runtime.run(toggleCloud);
  });

  if (state.phase === "review") {
    return <EditReview key={state.proposal.id} runtime={runtime} proposal={state.proposal} />;
  }

  const calibrated = camera === "on" && calibration.status === "calibrated";
  const canRecord = calibrated && (state.phase === "idle" || state.phase === "recording");
  const recording = state.phase === "recording";
  const region = "region" in state ? state.region : null;
  const label = {
    idle: "Record instruction",
    starting: "Starting microphone…",
    recording: "Microphone on · Finish",
    transcribing: "Transcribing locally…",
    generating:
      state.phase === "generating" && state.route === "cloud"
        ? "Preparing edit with OpenAI…"
        : "Preparing local edit…",
  }[state.phase];

  return (
    <div className="voice-controls" ref={ref}>
      <button
        type="button"
        className="button gaze-button"
        data-voice-target="voice-clutch"
        data-voice-finish-recording={recording ? "" : undefined}
        data-voice-label={recording ? "Finish" : undefined}
        data-voice-aliases={
          recording
            ? "Stop recording|Finish instruction|Done recording"
            : "Start recording an instruction"
        }
        data-dwelled={highlighted === "voice-clutch"}
        disabled={!canRecord || !clutch}
        onClick={() => runtime.run(clutch)}
      >
        <span role="status">{label}</span>
        {canRecord ? <small>Look here, then double blink</small> : null}
      </button>
      <div className="voice-controls__hint">
        {state.phase !== "idle" ? (
          <small role="status">
            {region
              ? `${region.fromGaze ? "Gaze" : "Cursor"} context · lines ${region.startLine}–${region.endLine}`
              : "No edit region selected."}
          </small>
        ) : null}
        <small>
          {!calibrated
            ? "Calibrate gaze to use voice edits."
            : recording
              ? "Look at code until it highlights. Long blink to cancel."
              : state.phase !== "idle"
                ? "Long blink to cancel."
                : `Say “${retry}” to retry the last instruction.`}
        </small>
      </div>
      {recording ? (
        <span aria-label="Microphone recording" className="voice-controls__recording" />
      ) : null}
      {cloud.configured ? (
        <button
          className="button gaze-button voice-controls__cloud"
          type="button"
          aria-pressed={cloud.enabled}
          data-voice-exact=""
          disabled={!toggleCloud || (!cloud.enabled && state.phase !== "idle")}
          data-voice-target="edit-cloud"
          data-dwelled={highlighted === "edit-cloud"}
          onClick={() => runtime.run(toggleCloud)}
        >
          {cloud.enabled ? "Disable cloud edits" : "Enable cloud edits"}
          <small>Sends instructions and code regions to OpenAI</small>
        </button>
      ) : null}
    </div>
  );
}

function EditReview({ runtime, proposal }: { runtime: Runtime; proposal: EditProposal }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const diffRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const cloud = useStore(runtime.voice.cloud);
  const canEscalate =
    proposal.route === "local" &&
    cloud.enabled &&
    Boolean(runtime.voice.models.current("model.cloud"));
  const confirm = useConfigValue(runtime.config, "edit.review.double_blink.action");
  const reject = useConfigValue(runtime.config, "edit.review.long_blink.action");
  const clutch = useConfigValue(runtime.config, "voice.clutch.action");
  const retry = useConfigValue(runtime.config, "voice.retry_phrase");
  const { ref, highlighted } = useVoiceTargets(runtime, shown ? proposal.id : "", (id) => {
    const current = runtime.voice.state.get();
    if (current.phase !== "review" || current.proposal.id !== proposal.id) return;
    if (id === "edit:accept" && shown && confirm) {
      runtime.run(confirm, { editId: proposal.id, approval: gestureApproval });
    } else if (id === "edit:retry" && clutch) {
      runtime.run(clutch);
    } else if (id === "edit:dismiss") {
      runtime.run("voice.cancel");
    } else if (id === "edit:previous" || id === "edit:next") {
      runtime.run("edit.review.page", { direction: id === "edit:previous" ? -1 : 1 });
    }
  });

  useEffect(() => {
    const dialog = dialogRef.current;
    const container = diffRef.current;
    if (!dialog || !container) return;
    dialog.showModal();
    const style = getComputedStyle(document.documentElement);
    const diff = monaco.editor.createDiffEditor(container, {
      theme: editorThemeName,
      ...editorFontOptions(style),
      automaticLayout: true,
      readOnly: true,
      originalEditable: false,
      renderSideBySide: false,
      wordWrap: "on",
      ignoreTrimWhitespace: false,
      // The preview contains only the changed lines and their immediate surroundings.
      maxComputationTime: 0,
      scrollBeyondLastLine: false,
      minimap: { enabled: false },
      lineNumbers: (lineNumber) => String(proposal.startLine + lineNumber - 1),
    });
    const original = monaco.editor.createModel(proposal.before, proposal.language);
    const modified = monaco.editor.createModel(proposal.after, proposal.language);
    const updated = diff.onDidUpdateDiff(() => {
      const changes = diff.getLineChanges();
      if (changes?.length) {
        diff.revealLine(changes[0]?.modifiedStartLineNumber || 1);
        setShown(true);
        updated.dispose();
      }
    });
    diff.setModel({ original, modified });

    const unregisterPage = runtime.actions.register("edit.review.page", ({ args }) => {
      const { direction } = args;
      if (direction !== -1 && direction !== 1) return;
      const editor = diff.getModifiedEditor();
      editor.setScrollTop(editor.getScrollTop() + direction * editor.getLayoutInfo().height);
    });

    return () => {
      unregisterPage();
      updated.dispose();
      diff.dispose();
      original.dispose();
      modified.dispose();
      dialog.close();
    };
  }, [runtime, proposal]);

  return (
    <dialog
      className="edit-review"
      aria-labelledby="edit-review-title"
      ref={dialogRef}
      onCancel={(event) => {
        event.preventDefault();
        runtime.run("voice.cancel");
      }}
    >
      <div className="edit-review__layout">
        <header className="edit-review__header">
          <strong id="edit-review-title">
            Review {proposal.route === "cloud" ? "OpenAI" : "local"} changes to {proposal.file}
          </strong>
          <span title={proposal.instruction}>{proposal.instruction}</span>
        </header>
        <div className="edit-review__diff" ref={diffRef} aria-label="Proposed code changes" />
        <div className="edit-review__actions" ref={ref}>
          <span
            className="button gaze-button edit-review__approve"
            aria-disabled={!shown || !confirm}
            data-voice-target={shown && confirm ? "edit:accept" : undefined}
            data-dwelled={highlighted === "edit:accept"}
          >
            {shown ? "Apply to session" : "Preparing diff…"}
            {shown && confirm ? <small>Look here, then double blink</small> : null}
          </span>
          <button
            className="button gaze-button"
            type="button"
            onClick={() => runtime.run("edit.reject")}
          >
            {canEscalate ? "Reject and try OpenAI" : "Reject"}
            {reject === "edit.reject" ? <small>Long blink</small> : null}
          </button>
          {canEscalate ? (
            <button
              className="button gaze-button"
              type="button"
              data-voice-target="edit:dismiss"
              data-dwelled={highlighted === "edit:dismiss"}
              onClick={() => runtime.run("voice.cancel")}
            >
              Dismiss
              <small>Look here, then double blink</small>
            </button>
          ) : null}
          <button
            className="button gaze-button"
            type="button"
            disabled={!clutch}
            data-voice-target="edit:retry"
            data-dwelled={highlighted === "edit:retry"}
            onClick={() => runtime.run(clutch)}
          >
            Record again
            <small>Double blink, then say “{retry}”</small>
          </button>
          <button
            className="button gaze-button"
            type="button"
            data-voice-target="edit:previous"
            data-dwelled={highlighted === "edit:previous"}
            onClick={() => runtime.run("edit.review.page", { direction: -1 })}
          >
            Page up
          </button>
          <button
            className="button gaze-button"
            type="button"
            data-voice-target="edit:next"
            data-dwelled={highlighted === "edit:next"}
            onClick={() => runtime.run("edit.review.page", { direction: 1 })}
          >
            Page down
          </button>
          <FeedbackControls runtime={runtime} activeOnly />
        </div>
      </div>
      <GazeDot bus={runtime.bus} />
    </dialog>
  );
}
