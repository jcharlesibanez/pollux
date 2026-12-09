import { useEffectEvent, useLayoutEffect, useState, type RefObject } from "react";
import type { ActionArgs } from "../../core/actions";
import type { GazePoint } from "../../core/gaze-provider";
import type { Runtime } from "../runtime";
import { registerDwellTargets } from "./dwell-targets";

interface GazeButtons {
  attribute:
    | "data-folder-target"
    | "data-practice-target"
    | "data-feedback-target"
    | "data-voice-command-target";
  available: () => boolean;
  confirm: (targetId: string, sample: ActionArgs) => void;
  scroll?: () => HTMLElement | null;
  sampleFor?: (targetId: string) => boolean;
  practice?: boolean;
  feedbackReview?: boolean;
}

function buttons(root: HTMLElement, selector: string): HTMLButtonElement[] {
  if (root instanceof HTMLButtonElement) return root.matches(selector) ? [root] : [];
  return Array.from(root.querySelectorAll<HTMLButtonElement>(selector));
}

function visibleAt(button: HTMLButtonElement, x: number, y: number): boolean {
  return button.contains(document.elementFromPoint(x, y));
}

function buttonAt(
  root: HTMLElement,
  attribute: GazeButtons["attribute"],
  x: number,
  y: number,
  radius: number,
  hysteresis: number,
  previous: string | null,
): string | null {
  const direct = document.elementFromPoint(x, y)?.closest("button");
  if (direct) {
    return root.contains(direct) && direct.matches(":enabled")
      ? direct.getAttribute(attribute)
      : null;
  }
  if (radius <= 0) return null;
  const candidates = buttons(root, `button[${attribute}][data-gaze-assist]:enabled`).flatMap(
    (button) => {
      const { left, right, top, bottom, width, height } = button.getBoundingClientRect();
      if (width <= 2 || height <= 2) return [];
      // Probe the nearest point just inside the border so clipped or covered controls
      // cannot attract a gaze point through another surface.
      const nearX = Math.max(left + 1, Math.min(right - 1, x));
      const nearY = Math.max(top + 1, Math.min(bottom - 1, y));
      const distance = Math.hypot(x - nearX, y - nearY);
      const id = button.getAttribute(attribute);
      const range = radius + (id === previous ? hysteresis : 0);
      return id && distance <= range && visibleAt(button, nearX, nearY) ? [{ id, distance }] : [];
    },
  );
  candidates.sort((a, b) => a.distance - b.distance);
  const [nearest, second] = candidates;
  if (!nearest) return null;
  if (second && second.distance - nearest.distance <= hysteresis) {
    return candidates.some(({ id }) => id === previous) ? previous : null;
  }
  return nearest.id;
}

export function gazeButtonSample(
  button: HTMLButtonElement,
  point: GazePoint | null,
  axis: "both" | "vertical" = "both",
  practice = false,
): ActionArgs | null {
  if (!point) return null;
  // In everyday use people can look anywhere inside a button. Treat the center
  // as a known gaze point only in practice, where the user is asked to look there.
  if (!practice && visibleAt(button, point.x, point.y)) return null;
  const { left, top, width, height } = button.getBoundingClientRect();
  // File names are aligned to the left at different indent levels. Only the row's
  // vertical center is a reliable anchor across repeated selections.
  const expectedX = axis === "vertical" ? point.x : left + width / 2;
  const expectedY = top + height / 2;
  if (!visibleAt(button, expectedX, expectedY)) return null;
  return { expectedX, expectedY, observedX: point.x, observedY: point.y };
}

export function useGazeButtons(
  runtime: Runtime,
  root: RefObject<HTMLElement | null>,
  {
    attribute,
    available,
    confirm,
    scroll,
    sampleFor,
    practice = false,
    feedbackReview = false,
  }: GazeButtons,
): string | null {
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const isAvailable = useEffectEvent(available);
  const confirmTarget = useEffectEvent(confirm);
  const scrollTarget = useEffectEvent(() => scroll?.());
  const shouldSample = useEffectEvent((id: string) => sampleFor?.(id) ?? false);
  useLayoutEffect(() => {
    const region = root.current;
    if (!region) return;
    const targets = registerDwellTargets(runtime, {
      targetAt(x, y, _t, previous) {
        return buttonAt(
          region,
          attribute,
          x,
          y,
          runtime.config.get("gaze.target_radius_px"),
          Math.max(0, runtime.config.get("gaze.target_hysteresis_px")),
          previous,
        );
      },
      highlight: setHighlighted,
      available: () => document.hasFocus() && isAvailable(),
      sampleFor: (id) => shouldSample(id),
      practice,
      feedbackReview,
      confirm(id, sample) {
        const button = buttons(region, `button[${attribute}]:enabled`).find(
          (button) => button.getAttribute(attribute) === id,
        );
        if (button?.isConnected) {
          confirmTarget(id, gazeButtonSample(button, sample, "both", practice) ?? {});
        }
      },
    });
    const list = scrollTarget();
    const clearPickerDwell = runtime.folderPicker.subscribe(targets.reset);
    const clearVoiceDwell = runtime.voice.state.subscribe(targets.reset);
    const clearJumpDwell = runtime.lineJump.subscribe(targets.reset);
    window.addEventListener("blur", targets.reset);
    list?.addEventListener("scroll", targets.reset);
    return () => {
      list?.removeEventListener("scroll", targets.reset);
      window.removeEventListener("blur", targets.reset);
      clearJumpDwell();
      clearVoiceDwell();
      clearPickerDwell();
      targets.dispose();
    };
  }, [runtime, root, attribute, practice, feedbackReview]);
  return highlighted;
}
