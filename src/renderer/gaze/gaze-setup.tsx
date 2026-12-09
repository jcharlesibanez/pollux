import { useLayoutEffect, useRef, useSyncExternalStore, type CSSProperties } from "react";
import type { ActionArgs } from "../../core/actions";
import type { CalibrationState } from "../../input/gaze/gaze-tracker";
import { FeedbackControls } from "../feedback/feedback-controls";
import type { Runtime } from "../runtime";
import { useConfigValue } from "../store";
import { practiceButtons, type GazePractice } from "./gaze-actions";
import { useGazeButtons } from "./gaze-buttons";
import { GazeDot } from "./gaze-dot";

type DotCalibration = Extract<CalibrationState, { status: "calibrating" }>;

const practiceActions: Readonly<Record<string, string>> = {
  "practice:done": "gaze.practice.finish",
  "practice:redo": "gaze.refit",
  "practice:reset": "gaze.learning.reset",
};

function TestButtons({
  runtime,
  practice,
  confirmations,
  validationErrorPx,
  motionLearned,
  screenProjection,
  tracking,
}: {
  runtime: Runtime;
  practice: GazePractice;
  confirmations: number;
  validationErrorPx?: number | undefined;
  motionLearned?: boolean | undefined;
  screenProjection?: boolean | undefined;
  tracking: string;
}) {
  const surface = useRef<HTMLElement>(null);
  const binding = useConfigValue(runtime.config, "gaze.practice.double_blink.action");
  const calibrate = useConfigValue(runtime.config, "gestures.long_blink.action");
  const learning = useConfigValue(runtime.config, "gaze.learning.enabled");
  const activate = (id: string, sample: ActionArgs = {}) => {
    const action = practiceActions[id] ?? binding;
    if (action) runtime.run(action, { ...sample, targetId: id });
  };
  const highlighted = useGazeButtons(runtime, surface, {
    attribute: "data-practice-target",
    practice: true,
    available: () => runtime.gaze.state.get().practice !== null,
    sampleFor: (id) => practiceButtons.some((button) => button.id === id),
    confirm: activate,
  });
  const button = (id: string) => ({
    type: "button" as const,
    "data-practice-target": id,
    "data-gaze-assist": "",
    "data-dwelled": highlighted === id,
    onClick: () => activate(id),
  });
  const checked = Object.keys(practice.trials).length;
  const measured = Object.values(practice.trials).filter((error) => error !== null);
  const offset = measured.length
    ? Math.round(measured.reduce((sum, error) => sum + error, 0) / measured.length)
    : null;

  return (
    <section className="gaze-practice" ref={surface}>
      <header className="gaze-practice__header">
        <h2 id="gaze-setup-title">Test your gaze</h2>
        <p>Look at the center of each button. Double blink when it highlights.</p>
        <div className="gaze-practice__status" role="status">
          <span>{tracking}</span>
          {validationErrorPx !== undefined ? (
            <span>Verification error {Math.round(validationErrorPx)} px</span>
          ) : null}
          {screenProjection ? (
            <span>3D gaze fit</span>
          ) : motionLearned ? (
            <span>Head movement calibrated</span>
          ) : null}
          <span>
            {checked === 0 && practice.restored
              ? "Saved calibration loaded"
              : `${checked} of ${practiceButtons.length} tried`}
          </span>
          {offset !== null ? <span>Average offset {offset} px</span> : null}
        </div>
      </header>
      <div className="gaze-practice__targets" aria-label="Practice buttons">
        {practiceButtons.map(({ id, label }) => {
          const tried = Object.hasOwn(practice.trials, id);
          return (
            <button className="button gaze-button" key={id} data-tried={tried} {...button(id)}>
              <span>{label}</span>
              <small>{highlighted === id ? "Double blink" : tried ? "Confirmed" : "\u00a0"}</small>
            </button>
          );
        })}
      </div>
      <footer className="gaze-practice__footer">
        <div className="gaze-practice__status" role="status">
          {learning ? (
            <span>
              {confirmations > 0
                ? `Learned from ${confirmations} confirmations`
                : "Learns from steady gaze before confirmation"}
            </span>
          ) : null}
          {calibrate === "gaze.calibrate" ? <span>Long blink to redo dots</span> : null}
        </div>
        <FeedbackControls runtime={runtime} activeOnly />
        <div className="gaze-practice__actions">
          <button className="button gaze-button" {...button("practice:redo")}>
            Redo dots
          </button>
          {learning ? (
            <button
              className="button gaze-button"
              disabled={confirmations === 0}
              {...button("practice:reset")}
            >
              Reset learning
            </button>
          ) : null}
          <button className="button gaze-button gaze-practice__done" {...button("practice:done")}>
            Done
          </button>
        </div>
      </footer>
      <GazeDot bus={runtime.bus} />
    </section>
  );
}

export function GazeSetup({
  runtime,
  calibration,
  practice,
  foreground,
}: {
  runtime: Runtime;
  calibration: CalibrationState;
  practice: GazePractice | null;
  foreground: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const calibrateAction = useConfigValue(runtime.config, "gestures.long_blink.action");
  const faceTracked = useSyncExternalStore(
    runtime.gaze.diagnostics.subscribe,
    () => runtime.gaze.diagnostics.get().face !== null,
  );
  const tracking = !foreground
    ? "Tracking paused"
    : faceTracked
      ? "Eyes tracked"
      : "Finding your eyes";
  function cancel() {
    runtime.run(practice ? "gaze.practice.finish" : "gaze.calibrate");
  }
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const fit = calibration.status === "calibrated" ? calibration : null;

  return (
    <dialog
      aria-labelledby="gaze-setup-title"
      className="gaze-calibration"
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
    >
      {practice ? (
        <TestButtons
          runtime={runtime}
          practice={practice}
          confirmations={fit?.confirmations ?? 0}
          validationErrorPx={fit?.validationErrorPx}
          motionLearned={fit?.motionLearned}
          screenProjection={fit?.screenProjection}
          tracking={tracking}
        />
      ) : calibration.status === "calibrating" ? (
        <CalibrateDots
          runtime={runtime}
          calibration={calibration}
          faceTracked={faceTracked}
          foreground={foreground}
          cancel={cancel}
          longBlink={calibrateAction === "gaze.calibrate"}
        />
      ) : null}
    </dialog>
  );
}

function CalibrateDots({
  runtime,
  calibration: { target, progress, steady, retrying },
  faceTracked,
  foreground,
  cancel,
  longBlink,
}: {
  runtime: Runtime;
  calibration: DotCalibration;
  faceTracked: boolean;
  foreground: boolean;
  cancel: () => void;
  longBlink: boolean;
}) {
  let instruction = "Look at the center of the dot";
  if (retrying) instruction = "Look at the center of this dot again";
  if (!steady) instruction = "Hold your gaze steady on the dot";
  if (target.phase === "motion") {
    instruction = "Keep looking at the dot. Lean a little closer or farther if comfortable.";
  }
  if (!faceTracked) instruction = "Move into camera view";
  if (!foreground) instruction = "Return to Pollux to continue";
  return (
    <>
      <header className="gaze-calibration__instructions">
        <h2 id="gaze-setup-title">
          {target.phase === "verify" ? "Check gaze accuracy" : "Calibrate gaze"}
        </h2>
        <p role="status">{instruction}</p>
        <span>
          Dot {target.number} of {target.total}
        </span>
      </header>
      <span
        aria-hidden="true"
        className="gaze-calibration__target"
        style={
          {
            left: `${target.x * 100}%`,
            top: `${target.y * 100}%`,
            "--pollux-calibration-progress": `${steady ? progress * 100 : 0}%`,
          } as CSSProperties
        }
      />
      <div className="gaze-controls__actions gaze-calibration__actions">
        <button className="button gaze-button" type="button" onClick={cancel}>
          Cancel calibration
          {longBlink ? <small>Long blink</small> : null}
        </button>
        <FeedbackControls runtime={runtime} activeOnly />
      </div>
    </>
  );
}
