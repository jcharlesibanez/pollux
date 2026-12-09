import { describe, expect, it, vi } from "vitest";
import defaults from "../../../defaults/config.json";
import { createActionRegistry } from "../../core/actions";
import { createConfigStore } from "../../core/config";
import { createEventBus } from "../../core/event-bus";
import type { PolluxBridge } from "../../shared/ipc";
import { registerGazeActions } from "../gaze/gaze-actions";
import type { AppState } from "../runtime";
import { createStore } from "../store";
import type { FolderPickerState } from "../workspace-actions";
import { registerFeedbackActions } from "./feedback-actions";
import type { recordWindow } from "./window-recording";

function harness() {
  const actions = createActionRegistry();
  const reportError = vi.fn();
  const bus = createEventBus({ onError: reportError });
  const config = createConfigStore(defaults, { onError: reportError });
  const state = createStore<AppState>({ workspace: null, file: null, error: null });
  const folderPicker = createStore<FolderPickerState | null>(null);
  const gaze = registerGazeActions({
    actions,
    bus,
    config,
    clearError: vi.fn(),
    report: reportError,
    run: (action) => void actions.run(action),
  });
  const bridge = {
    feedback: {
      begin: vi.fn<PolluxBridge["feedback"]["begin"]>().mockResolvedValue("recording"),
      captureFrame: vi.fn<PolluxBridge["feedback"]["captureFrame"]>().mockResolvedValue(null),
      end: vi.fn<PolluxBridge["feedback"]["end"]>().mockResolvedValue(undefined),
      save: vi.fn<PolluxBridge["feedback"]["save"]>().mockResolvedValue("/feedback.zip"),
    },
  };
  const screen = {
    startedAt: performance.now(),
    width: 800,
    height: 500,
    stop: vi.fn().mockResolvedValue(new Blob(["screen fixture"])),
  };
  const capture = vi.fn<typeof recordWindow>(() => screen);
  const recording = registerFeedbackActions(
    { actions, bus, bridge, config, gaze, state, folderPicker },
    capture,
  );
  return { actions, bus, bridge, gaze, recording, capture, screen };
}

describe("local feedback recording", () => {
  it("captures screen timing and eye data, and saves only on an explicit action", async () => {
    const { actions, bridge, bus, gaze, recording, capture } = harness();
    await actions.run("feedback.start");
    expect(recording.state.get()).toMatchObject({ phase: "recording" });
    const screen = capture.mock.calls[0]![0];
    const t = performance.now();
    gaze.diagnostics.update((current) => ({
      ...current,
      observedAt: t,
      face: {
        eyes: { x: 0.06, y: -0.03 },
        eyeOffsets: { left: { x: 0.08, y: -0.04 }, right: { x: 0.04, y: -0.02 } },
        eyeLids: { left: { center: 0.03, opening: 0.2 } },
        blendshapes: { eyeBlinkLeft: 0.05, eyeBlinkRight: 0.18, mouthSmileLeft: 0.8 },
        head: { x: 0.01, y: 0.03 },
        cameraPose: { x: 22, y: 11, depth: 54, roll: 0 },
      },
    }));
    bus.emit({ type: "gaze", x: 402, y: 200, confidence: 0.82, t });
    bus.emit({ type: "dwell", x: 402, y: 200, targetId: "folder:start", t });
    bus.emit({ type: "gesture", name: "double_blink", t });
    bus.emit({ type: "voice", text: "private transcript", final: true, t });
    recording.recordAction("folder.open", { targetId: "folder:start", code: "private code" });
    screen.onFrame({
      requestedAt: t,
      viewport: { width: 800, height: 460, scale: 1 },
      picture: { x: 0, y: 0, width: 800, height: 460 },
    });
    expect(screen.caption()).toEqual([
      "Iris L 0.080, -0.040  R 0.040, -0.020  ·  Blink L 0.05  R 0.18",
      "Cursor 402, 200 px  ·  Tracking",
    ]);
    await actions.run("feedback.activate", { targetId: "feedback:worked" });
    screen.onForeground(false);
    screen.onForeground(true);
    await actions.run("feedback.activate", { targetId: "feedback:problem" });
    await actions.run("feedback.stop");
    expect(bridge.feedback.end).toHaveBeenCalledExactlyOnceWith("recording");
    expect(bridge.feedback.save).not.toHaveBeenCalled();
    expect(recording.state.get()).toMatchObject({ phase: "review", open: true });
    await actions.run("feedback.note", { text: "The cursor resumed after restore." });
    await actions.run("feedback.save");
    const [json, video] = bridge.feedback.save.mock.calls[0]!;
    expect(video.byteLength).toBeGreaterThan(0);
    const payload = JSON.parse(json) as { timeline: unknown[] };
    expect(payload).toMatchObject({
      version: 1,
      note: "The cursor resumed after restore.",
      screen: { file: "screen.webm", width: 800, height: 500 },
      markers: [{ kind: "worked" }, { kind: "problem" }],
    });
    expect(payload.timeline).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "eye-sample",
          eyes: {
            combined: { x: 0.06, y: -0.03 },
            left: { x: 0.08, y: -0.04 },
            right: { x: 0.04, y: -0.02 },
            lids: { left: { center: 0.03, opening: 0.2 }, right: null },
            blinkLeft: 0.05,
            blinkRight: 0.18,
            headAngles: { x: 0.01, y: 0.03 },
          },
        }),
        expect.objectContaining({ type: "gesture", name: "double_blink" }),
        expect.objectContaining({ type: "dwell", targetId: "folder:start" }),
        expect.objectContaining({
          type: "screen-frame",
          picture: { x: 0, y: 0, width: 800, height: 460 },
        }),
        expect.objectContaining({ type: "foreground", active: false }),
      ]),
    );
    for (const withheld of ["cameraPose", "mouthSmileLeft", "private transcript", "private code"]) {
      expect(json).not.toContain(withheld);
    }
    expect(recording.state.get()).toEqual({ phase: "idle", savedPath: "/feedback.zip" });
  });

  it("releases a cancelled camera-independent start when its IPC reply arrives late", async () => {
    const { actions, bridge, recording, capture } = harness();
    let allow = () => undefined;
    bridge.feedback.begin.mockReturnValueOnce(
      new Promise((resolve) => {
        allow = () => {
          resolve("late");
        };
      }),
    );
    const pending = actions.run("feedback.start");
    expect(recording.state.get().phase).toBe("starting");
    await actions.run("feedback.stop");
    allow();
    await pending;
    expect(bridge.feedback.end).toHaveBeenCalledExactlyOnceWith("late");
    expect(capture).not.toHaveBeenCalled();
    expect(recording.state.get().phase).toBe("idle");
  });

  it("keeps the video and note if writing fails and allows retrying", async () => {
    const { actions, bridge, recording, screen } = harness();
    bridge.feedback.save.mockRejectedValueOnce(new Error("Downloads is unavailable."));
    await actions.run("feedback.start");
    await actions.run("feedback.stop");
    expect(screen.stop).toHaveBeenCalledOnce();
    await actions.run("feedback.note", { text: "Keep this note." });
    await actions.run("feedback.save");
    expect(recording.state.get()).toMatchObject({
      phase: "review",
      saving: false,
      error: "Downloads is unavailable.",
      review: { note: "Keep this note." },
    });
    await actions.run("feedback.save");
    expect(bridge.feedback.save).toHaveBeenCalledTimes(2);
    expect(recording.state.get().phase).toBe("idle");
  });
});
