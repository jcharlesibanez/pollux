import type { RefObject } from "react";
import { useGazeButtons } from "../gaze/gaze-buttons";
import type { Runtime } from "../runtime";

interface FolderTargets {
  available: () => boolean;
  confirm: (targetId: string) => void;
  scroll?: () => HTMLElement | null;
}

export function useFolderTargets(
  runtime: Runtime,
  root: RefObject<HTMLElement | null>,
  options: FolderTargets,
): string | null {
  return useGazeButtons(runtime, root, {
    ...options,
    attribute: "data-folder-target",
    sampleFor: (id) => id === "folder:start" || id === "folder:open",
    confirm(id, sample) {
      if (sample.observedX !== undefined) runtime.run("gaze.learn", sample);
      options.confirm(id);
    },
  });
}
