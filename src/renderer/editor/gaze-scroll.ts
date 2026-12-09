import type { editor } from "monaco-editor/editor";
import type { Dispose } from "../../core/dispose";
import type { Runtime } from "../runtime";

export interface ScrollZone {
  direction: "up" | "down";
  /** Fraction of the way from the inside of the zone to the editor edge. */
  depth: number;
}

export function registerEditorScroll(
  { actions, bus, config, gaze, run }: Pick<Runtime, "actions" | "bus" | "config" | "gaze" | "run">,
  editor: Pick<editor.ICodeEditor, "getScrollTop" | "setScrollTop" | "onDidChangeModel">,
  zoneAt: (x: number, y: number) => ScrollZone | null,
): Dispose {
  let previous: { direction: ScrollZone["direction"]; t: number } | null = null;
  let carry = 0;

  function reset(): void {
    previous = null;
    carry = 0;
  }

  function scroll(pixels: unknown, sign: number): void {
    if (typeof pixels !== "number" || !Number.isFinite(pixels) || pixels <= 0) {
      throw new TypeError("Scroll actions require a positive number of pixels.");
    }
    editor.setScrollTop(editor.getScrollTop() + sign * pixels);
  }

  const disposeUp = actions.register("scroll.up", ({ args }) => scroll(args.pixels, -1));
  const disposeDown = actions.register("scroll.down", ({ args }) => scroll(args.pixels, 1));
  const disposeClutch = bus.on("clutch", reset);
  const disposePause = gaze.diagnostics.subscribe(() => {
    if (gaze.diagnostics.get().gazePaused) reset();
  });
  const modelChange = editor.onDidChangeModel(reset);
  const disposeGaze = bus.on("gaze", ({ x, y, confidence, t }) => {
    const zone = confidence > 0 && gaze.state.get().clutchActive ? zoneAt(x, y) : null;
    if (!zone) {
      reset();
      return;
    }
    if (previous && t <= previous.t) return;

    const elapsed = previous?.direction === zone.direction ? t - previous.t : 0;
    previous = { direction: zone.direction, t };
    if (!elapsed || elapsed > config.get("gaze.max_frame_gap_ms")) {
      carry = 0;
      return;
    }

    const speed = config.get("gaze.scroll.max_speed_px_per_sec");
    // Keep subpixel movement at low speeds, since Monaco rounds scroll positions.
    carry += (Math.max(0, speed) * zone.depth * elapsed) / 1000;
    const pixels = Math.floor(carry);
    carry -= pixels;
    if (pixels > 0) run(`scroll.${zone.direction}`, { pixels });
  });

  return () => {
    disposeGaze();
    disposePause();
    disposeClutch();
    modelChange.dispose();
    disposeDown();
    disposeUp();
  };
}
