import type { EyeHoldOptions } from "../../input/gestures/eye-hold";
import { FeedbackControls } from "../feedback/feedback-controls";
import type { Runtime } from "../runtime";
import { useConfigValue, useStore } from "../store";
import { VoiceCommandControl } from "../voice/voice-command-control";
import { GazeDot } from "./gaze-dot";
import { GazeSetup } from "./gaze-setup";

function CalibrationButton({ runtime }: { runtime: Runtime }) {
  const { camera } = useStore(runtime.gaze.state);
  const calibrateAction = useConfigValue(runtime.config, "gestures.long_blink.action");
  return (
    <button
      className="button gaze-button"
      type="button"
      onClick={() => runtime.run("gaze.calibrate")}
    >
      {camera === "starting" ? "Cancel calibration" : "Calibrate gaze"}
      {camera === "off" ? <small>Starts camera</small> : null}
      {camera === "on" && calibrateAction === "gaze.calibrate" ? <small>Long blink</small> : null}
    </button>
  );
}

function GazeDiagnostics({
  runtime,
  options,
  doubleBlinkCloseThreshold,
  foreground,
}: {
  runtime: Runtime;
  options: EyeHoldOptions;
  doubleBlinkCloseThreshold: number;
  foreground: boolean;
}) {
  const { face, detectors } = useStore(runtime.gaze.diagnostics);
  const tracking = !foreground ? "Tracking paused" : face ? "Eyes tracked" : "Finding your eyes";
  return (
    <>
      <strong role="status">Camera on · {tracking}</strong>
      <dl className="gaze-diagnostics">
        <dt>Eye blink left</dt>
        <dd>{face?.blendshapes["eyeBlinkLeft"]?.toFixed(2) ?? "—"}</dd>
        <dt>Eye blink right</dt>
        <dd>{face?.blendshapes["eyeBlinkRight"]?.toFixed(2) ?? "—"}</dd>
        <dt>Long blink</dt>
        <dd>{detectors["long_blink"] ?? "—"}</dd>
        <dt>Double blink</dt>
        <dd>{detectors["double_blink"] ?? "—"}</dd>
        <dt>Left wink</dt>
        <dd>{detectors["wink_left"] ?? "—"}</dd>
        <dt>Right wink</dt>
        <dd>{detectors["wink_right"] ?? "—"}</dd>
        <dt>Eye hold close / open</dt>
        <dd>
          {options.closeThreshold} / {options.openThreshold}
        </dd>
        <dt>Double blink close</dt>
        <dd>{doubleBlinkCloseThreshold}</dd>
        <dt>Hold / cooldown</dt>
        <dd>
          {options.holdMs} / {options.cooldownMs} ms
        </dd>
      </dl>
    </>
  );
}

export function GazeControls({ runtime }: { runtime: Runtime }) {
  const {
    camera,
    calibration,
    clutchActive,
    eyeHold,
    doubleBlinkCloseThreshold,
    foreground,
    practice,
  } = useStore(runtime.gaze.state);
  const stopAction = useConfigValue(runtime.config, "gestures.wink_left.action");
  const scrollAction = useConfigValue(runtime.config, "gestures.wink_right.action");

  if (camera === "unavailable") {
    return (
      <aside className="gaze-controls">
        <VoiceCommandControl runtime={runtime} />
        <FeedbackControls runtime={runtime} />
      </aside>
    );
  }
  if (camera === "on" && (calibration.status === "calibrating" || practice)) {
    return (
      <GazeSetup
        runtime={runtime}
        calibration={calibration}
        foreground={foreground}
        practice={practice}
      />
    );
  }

  return (
    <>
      {camera === "on" ? <GazeDot bus={runtime.bus} /> : null}
      <aside aria-label="Gaze and voice controls" className="gaze-controls">
        {camera === "starting" ? <strong role="status">Starting camera…</strong> : null}
        {camera === "on" && eyeHold && doubleBlinkCloseThreshold !== null ? (
          <GazeDiagnostics
            runtime={runtime}
            options={eyeHold}
            doubleBlinkCloseThreshold={doubleBlinkCloseThreshold}
            foreground={foreground}
          />
        ) : null}
        {calibration.status === "failed" ? (
          <p role="alert">
            Calibration couldn’t find a reliable fit. Try following each dot again.
          </p>
        ) : null}
        {calibration.status === "calibrated" && calibration.keptPrevious ? (
          <p role="status">New calibration was unreliable. Using your previous fit.</p>
        ) : null}
        <div className="gaze-controls__actions">
          {camera === "on" && calibration.status === "calibrated" ? (
            <button
              aria-pressed={clutchActive}
              className="button gaze-button"
              type="button"
              onClick={() => runtime.run("gaze.clutch.toggle")}
            >
              Gaze scroll
              {scrollAction === "gaze.clutch.toggle" ? <small>Hold right wink</small> : null}
            </button>
          ) : null}
          <CalibrationButton runtime={runtime} />
          <VoiceCommandControl runtime={runtime} />
          {camera === "on" ? (
            <button
              className="button gaze-button"
              type="button"
              onClick={() => runtime.run("gaze.stop")}
            >
              Stop gaze
              {stopAction === "gaze.stop" ? <small>Hold left wink</small> : null}
            </button>
          ) : null}
        </div>
        <FeedbackControls runtime={runtime} />
      </aside>
    </>
  );
}
