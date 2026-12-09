import { useRef } from "react";
import { useGazeButtons } from "../gaze/gaze-buttons";
import type { Runtime } from "../runtime";
import { useConfigValue, useStore } from "../store";

export function VoiceCommandControl({
  runtime,
  inFolderPicker = false,
}: {
  runtime: Runtime;
  inFolderPicker?: boolean;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const { phase } = useStore(runtime.voice.commands);
  const action = useConfigValue(runtime.config, "voice.commands.toggle_action");
  const targetId = `voice:commands:${phase === "off" ? "enable" : "pause"}`;
  const highlighted = useGazeButtons(runtime, ref, {
    attribute: "data-voice-command-target",
    available: () => !runtime.lineJump.get() && runtime.voice.state.get().phase === "idle",
    confirm(id) {
      if (action && id === targetId) runtime.run(action);
    },
  });

  return (
    <button
      type="button"
      className="button gaze-button"
      ref={ref}
      disabled={!action}
      aria-pressed={phase !== "off"}
      data-voice-command-target={targetId}
      data-dwelled={highlighted === targetId}
      onClick={() => runtime.run(action)}
    >
      {phase === "off" ? "Enable voice commands" : "Pause voice commands"}
      <small>
        {phase === "off"
          ? "Starts local microphone"
          : phase === "starting"
            ? "Starting local speech recognition…"
            : phase === "edit"
              ? "Paused for voice edit"
              : inFolderPicker
                ? "Say “enter folder” and its name"
                : "Say “open folder”"}
      </small>
    </button>
  );
}
