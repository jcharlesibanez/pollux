import { describe, expect, it, vi } from "vitest";
import defaults from "../../../defaults/config.json";
import { createActionRegistry } from "../../core/actions";
import { createConfigStore } from "../../core/config";
import { createEventBus } from "../../core/event-bus";
import { registerGazeActions } from "../gaze/gaze-actions";
import type { Runtime } from "../runtime";
import { registerEditorScroll } from "./gaze-scroll";

function harness() {
  const report = vi.fn();
  const actions = createActionRegistry();
  const bus = createEventBus({ onError: report });
  const config = createConfigStore(defaults, { onError: report });
  const run: Runtime["run"] = (name, args) => void actions.run(name, args).catch(report);
  const gaze = registerGazeActions(
    { actions, bus, config, run, report, clearError: vi.fn() },
    { hasFocus: () => true },
  );
  gaze.state.update((current) => ({
    ...current,
    camera: "on",
    calibration: { status: "calibrated", fitError: 0 },
  }));
  config.set("gaze.scroll.max_speed_px_per_sec", 500);
  let modelChange = () => {};
  let scrollTop = 500;
  const setScrollTop = vi.fn((next: number) => (scrollTop = next));
  const disposeModelChange = vi.fn();
  const dispose = registerEditorScroll(
    { actions, bus, config, gaze, run },
    {
      getScrollTop: () => scrollTop,
      setScrollTop,
      onDidChangeModel(listener) {
        modelChange = () => {
          listener({ oldModelUrl: null, newModelUrl: null });
        };
        return { dispose: disposeModelChange };
      },
    },
    (x, y) => {
      if (x < 100) return null;
      if (y < 100) return { direction: "up", depth: (100 - y) / 100 };
      if (y > 400) return { direction: "down", depth: (y - 400) / 100 };
      return null;
    },
  );
  function sample(t: number, y: number, x = 400, confidence = 1): void {
    bus.emit({ type: "gaze", t, x, y, confidence });
  }
  return {
    actions,
    config,
    gaze,
    dispose,
    disposeModelChange,
    modelChange: () => modelChange(),
    sample,
    setScrollTop,
  };
}

describe("editor gaze scroll", () => {
  it("does not count time spent blinking as scroll time", async () => {
    const { actions, gaze, sample, setScrollTop, dispose } = harness();
    await actions.run("gaze.clutch.toggle");
    sample(0, 500);
    sample(20, 500);
    expect(setScrollTop).toHaveBeenCalledExactlyOnceWith(510);

    gaze.diagnostics.update((current) => ({ ...current, gazePaused: true }));
    gaze.diagnostics.update((current) => ({ ...current, gazePaused: false }));
    sample(150, 500);
    expect(setScrollTop).toHaveBeenCalledTimes(1);
    sample(170, 500);
    expect(setScrollTop).toHaveBeenLastCalledWith(520);
    dispose();
  });

  it("uses elapsed time and zone depth through the replaceable scroll actions", async () => {
    const { actions, sample, setScrollTop } = harness();
    sample(0, 500);
    sample(20, 500);
    expect(setScrollTop).not.toHaveBeenCalled();

    await actions.run("gaze.clutch.toggle");
    sample(40, 500);
    sample(60, 450);
    expect(setScrollTop).toHaveBeenLastCalledWith(505);
    sample(100, 500);
    expect(setScrollTop).toHaveBeenLastCalledWith(525);
    sample(120, 0);
    expect(setScrollTop).toHaveBeenCalledTimes(2);
    sample(140, 0);
    expect(setScrollTop).toHaveBeenLastCalledWith(515);

    const override = vi.fn();
    actions.register("scroll.up", override);
    sample(160, 0);
    expect(override).toHaveBeenCalledWith({ args: { pixels: 10 } });
    expect(setScrollTop).toHaveBeenCalledTimes(3);
  });

  it("starts a fresh segment after interruption and removes registrations on disposal", async () => {
    const { actions, config, dispose, disposeModelChange, modelChange, sample, setScrollTop } =
      harness();
    await actions.run("gaze.clutch.toggle");
    sample(0, 500);
    sample(20, 500);
    sample(40, 250);
    sample(60, 500);
    sample(80, 500, 50);
    sample(100, 500);
    sample(120, 500, 400, 0);
    sample(140, 500);
    modelChange();
    sample(160, 500);
    const afterGap = 161 + config.get("gaze.max_frame_gap_ms");
    sample(afterGap, 500);
    expect(setScrollTop).toHaveBeenCalledExactlyOnceWith(510);

    sample(afterGap + 20, 500);
    expect(setScrollTop).toHaveBeenLastCalledWith(520);
    await actions.run("gaze.clutch.release");
    await actions.run("gaze.clutch.toggle");
    sample(afterGap + 40, 500);
    expect(setScrollTop).toHaveBeenCalledTimes(2);

    dispose();
    sample(afterGap + 60, 500);
    expect(setScrollTop).toHaveBeenCalledTimes(2);
    expect(disposeModelChange).toHaveBeenCalledOnce();
    expect(actions.has("scroll.up")).toBe(false);
    expect(actions.has("scroll.down")).toBe(false);
  });
});
