import { useRef } from "react";
import type { Runtime } from "../runtime";
import { useConfigValue, useStore } from "../store";
import { useFolderTargets } from "./use-folder-targets";

export function OpenFolderButton({
  runtime,
  welcome = false,
}: {
  runtime: Runtime;
  welcome?: boolean;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const { camera, calibration } = useStore(runtime.gaze.state);
  const action = useConfigValue(runtime.config, "folder.open.double_blink.action");
  const ready = camera === "on" && calibration.status === "calibrated" && Boolean(action);
  const highlighted = useFolderTargets(runtime, ref, {
    available: () =>
      !runtime.folderPicker.get() &&
      !runtime.lineJump.get() &&
      runtime.voice.state.get().phase === "idle",
    confirm(targetId) {
      const binding = runtime.config.get("folder.open.double_blink.action");
      if (binding) runtime.run(binding, { source: "gaze", targetId });
    },
  });
  return (
    <>
      <button
        ref={ref}
        className={welcome ? "button button--large" : ready ? "button gaze-button" : "button"}
        type="button"
        data-voice-label="Open folder"
        data-voice-folder-picker=""
        data-folder-target={ready ? "folder:start" : undefined}
        data-gaze-assist=""
        data-dwelled={highlighted === "folder:start"}
        onClick={() => runtime.run("folder.open")}
      >
        {welcome ? "Open folder" : "Open…"}
      </button>
      {welcome && action && camera !== "unavailable" ? (
        <p className="empty-state__hint">
          {ready
            ? "Look at Open folder until it highlights, then double blink."
            : "Calibrate gaze to open folders hands-free."}
        </p>
      ) : null}
    </>
  );
}
