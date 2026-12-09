import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useGazeButtons } from "../gaze/gaze-buttons";
import { GazeDot } from "../gaze/gaze-dot";
import type { Runtime } from "../runtime";
import { useConfigValue, useStore } from "../store";
import type { FeedbackState } from "./feedback-actions";

function formatTime(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function useFeedbackButtons(
  runtime: Runtime,
  root: RefObject<HTMLElement | null>,
  feedbackReview = false,
) {
  const practice = Boolean(useStore(runtime.gaze.state).practice);
  const gesture = useConfigValue(runtime.config, "feedback.double_blink.action");
  const highlighted = useGazeButtons(runtime, root, {
    attribute: "data-feedback-target",
    practice,
    feedbackReview,
    available: () =>
      Boolean(root.current?.closest("dialog:modal")) || !document.querySelector("dialog:modal"),
    confirm(targetId) {
      if (gesture) runtime.run(gesture, { targetId });
    },
  });
  return (name: string) => {
    const targetId = `feedback:${name}`;
    return {
      type: "button" as const,
      "data-feedback-target": targetId,
      "data-dwelled": highlighted === targetId,
      onClick: () => runtime.run("feedback.activate", { targetId }),
    };
  };
}

export function FeedbackControls({
  runtime,
  activeOnly = false,
}: {
  runtime: Runtime;
  activeOnly?: boolean;
}) {
  const state = useStore(runtime.feedback.state);
  if (activeOnly && state.phase === "idle") return null;
  return <FeedbackActions runtime={runtime} state={state} />;
}

function FeedbackActions({ runtime, state }: { runtime: Runtime; state: FeedbackState }) {
  const root = useRef<HTMLElement>(null);
  const button = useFeedbackButtons(runtime, root);
  return (
    <section aria-label="Feedback recording" className="feedback-controls" ref={root}>
      {state.phase === "recording" ? (
        <>
          <div className="feedback-controls__status" role="status">
            <span className="feedback-controls__indicator" aria-hidden="true" />
            <strong>{state.foreground ? "Recording feedback" : "Screen capture paused"}</strong>
            {state.marker ? (
              <span>
                {state.marker.kind === "worked" ? "Worked" : "Problem"} at{" "}
                {formatTime(state.marker.atMs)}
              </span>
            ) : null}
          </div>
          <div className="feedback-controls__actions">
            <button
              className="button gaze-button"
              data-voice-aliases="It worked|Mark success"
              {...button("worked")}
            >
              Worked
            </button>
            <button
              className="button gaze-button"
              data-voice-aliases="Report a problem|Mark a problem"
              {...button("problem")}
            >
              Problem
            </button>
            <button
              className="button gaze-button"
              data-voice-aliases="Finish feedback recording|Stop recording feedback"
              {...button("stop")}
            >
              Stop recording
            </button>
          </div>
        </>
      ) : state.phase === "idle" ? (
        <>
          <button
            className="button gaze-button feedback-controls__start"
            data-voice-aliases="Start feedback recording|Start capturing feedback"
            {...button("start")}
          >
            Record feedback
            <small>Pollux window and eye measurements</small>
          </button>
          {state.savedPath ? (
            <p className="feedback-controls__saved" role="status" title={state.savedPath}>
              Saved in Downloads → Pollux Feedback
            </p>
          ) : null}
          {state.error ? <p role="alert">{state.error}</p> : null}
        </>
      ) : state.phase === "review" ? (
        <button className="button gaze-button feedback-controls__start" {...button("review")}>
          Review feedback
        </button>
      ) : (
        <div className="feedback-controls__actions">
          <span role="status">
            {state.phase === "starting" ? "Starting feedback recording…" : "Preparing feedback…"}
          </span>
          {state.phase === "starting" ? (
            <button className="button gaze-button" {...button("stop")}>
              Cancel
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}

export function FeedbackReview({ runtime }: { runtime: Runtime }) {
  const state = useStore(runtime.feedback.state);
  if (state.phase !== "review" || !state.open) return null;
  return <ReviewDialog runtime={runtime} state={state} />;
}

function ReviewDialog({
  runtime,
  state: { review, saving, error },
}: {
  runtime: Runtime;
  state: Extract<FeedbackState, { phase: "review" }>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const hasVideo = review.video.size > 0;
  const noteLimit = useConfigValue(runtime.config, "feedback.max_note_chars");
  const button = useFeedbackButtons(runtime, dialog, true);
  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);
  useLayoutEffect(() => {
    const player = video.current;
    if (!player) return;
    const source = URL.createObjectURL(review.video);
    player.src = source;
    return () => {
      player.removeAttribute("src");
      player.load();
      URL.revokeObjectURL(source);
    };
  }, [review.video]);
  useLayoutEffect(
    () =>
      runtime.actions.register("feedback.review.play", async () => {
        const player = video.current;
        if (!player) return;
        if (player.paused) await player.play();
        else player.pause();
      }),
    [runtime],
  );

  const { markers } = review.data;
  return (
    <dialog
      className="feedback-review"
      aria-labelledby="feedback-review-title"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        runtime.run("feedback.review.close");
      }}
    >
      <header className="feedback-review__header">
        <h2 id="feedback-review-title">Review feedback</h2>
        <span>
          {formatTime(review.durationMs)} · {markers.length}{" "}
          {markers.length === 1 ? "marker" : "markers"}
        </span>
      </header>
      {review.reason ? <p role="status">{review.reason}</p> : null}
      {hasVideo ? (
        <video
          aria-label="Pollux window and eye measurements"
          className="feedback-review__video"
          ref={video}
          controls
          muted
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
        />
      ) : (
        <p role="status">The window video is unavailable. The gaze log is ready to save.</p>
      )}
      {markers.length ? (
        <ol className="feedback-review__markers" aria-label="Feedback markers">
          {markers.map(({ atMs, kind }, index) => (
            <li key={index}>
              <time>{formatTime(atMs)}</time> {kind === "worked" ? "Worked" : "Problem"}
            </li>
          ))}
        </ol>
      ) : null}
      <label className="feedback-review__note">
        Notes for this recording
        <textarea
          aria-label="Notes for this recording"
          value={review.note}
          disabled={saving}
          maxLength={Math.max(1, noteLimit)}
          onChange={(event) => runtime.run("feedback.note", { text: event.target.value })}
          placeholder="What were you trying to do? What happened?"
        />
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <footer className="feedback-controls__actions">
        {hasVideo ? (
          <button className="button gaze-button" {...button("play")}>
            {playing ? "Pause preview" : "Play preview"}
          </button>
        ) : null}
        <button className="button gaze-button" disabled={saving} {...button("close")}>
          Close review
        </button>
        <button
          className="button gaze-button"
          disabled={saving}
          data-voice-exact=""
          {...button("discard")}
        >
          Discard recording
        </button>
        <button
          className="button gaze-button feedback-review__save"
          disabled={saving}
          {...button("save")}
        >
          {saving ? "Saving feedback…" : "Save feedback"}
          <small>Downloads → Pollux Feedback</small>
        </button>
      </footer>
      <GazeDot bus={runtime.bus} />
    </dialog>
  );
}
