import { describe, expect, it, vi } from "vitest";
import defaults from "../../../defaults/config.json";
import { createActionRegistry } from "../../core/actions";
import { createConfigStore } from "../../core/config";
import { createEventBus } from "../../core/event-bus";
import type { ModelRouter } from "../../core/voice-provider";
import { registerDwellTargets } from "../gaze/dwell-targets";
import { registerGazeActions } from "../gaze/gaze-actions";
import { createVoiceRuntime, gestureApproval, registerVoiceActions } from "./voice-actions";

const file = "example.ts";
const before = "const enabled = false;";
const after = "const enabled = true;";
const response = JSON.stringify({
  edits: [{ file, startLine: 1, endLine: 1, replacement: after }],
});

function harness(text = before) {
  const actions = createActionRegistry();
  const report = vi.fn();
  const bus = createEventBus({ onError: report });
  const config = createConfigStore(defaults, { onError: report });
  const run = (action: string, args?: Readonly<Record<string, unknown>>): void => {
    void actions.run(action, args).catch(report);
  };
  const dependencies = { actions, config, bus, report, run };
  const gaze = registerGazeActions({ ...dependencies, clearError: vi.fn() });
  gaze.state.update((current) => ({
    ...current,
    camera: "on",
    calibration: { status: "calibrated", fitError: 0 },
  }));
  const voice = createVoiceRuntime();
  const isCurrent = vi.fn(() => true);
  const apply = vi.fn();
  const cancel = vi.fn();
  const finish = vi.fn(() => Promise.resolve("Enable the flag."));
  const propose = vi.fn<ModelRouter["propose"]>(() => ({
    result: Promise.resolve(response),
    cancel: vi.fn(),
  }));
  const proposeCloud = vi.fn<ModelRouter["propose"]>(() => ({
    result: Promise.resolve(response),
    cancel: vi.fn(),
  }));
  voice.speech.register("speech", { start: () => ({ ready: Promise.resolve(), finish, cancel }) });
  voice.models.register("model", { propose });
  voice.models.register("model.cloud", { propose: proposeCloud });
  const dispose = registerVoiceActions(
    { ...dependencies, voice, gaze },
    {
      snapshot: () => ({
        file,
        language: "typescript",
        lines: text.split("\n"),
        before: text,
        cursor: 1,
        eol: "\n",
        isCurrent,
        apply,
        undo: vi.fn(),
      }),
      hasFocus: () => true,
      lineAt: (_x, y) => (y > 0 ? y : null),
    },
  );
  const submit = async () => {
    await actions.run("voice.toggle");
    await actions.run("voice.toggle");
  };
  const look = (line: number, t: number, confidence = 1) =>
    bus.emit({ type: "gaze", x: 1, y: line, confidence, t });
  return {
    ...dependencies,
    gaze,
    voice,
    dispose,
    finish,
    propose,
    proposeCloud,
    setCloudEnabled: (enabled: boolean) =>
      voice.cloud.update(() => ({ configured: true, enabled })),
    isCurrent,
    apply,
    cancel,
    submit,
    look,
  };
}

describe("local voice editing", () => {
  it("uses the dwelled gaze region and retains it when gaze moves to finish", async () => {
    const lines = Array.from({ length: 30 }, (_, index) => `const line${index + 1} = false;`);
    const h = harness(lines.join("\n"));
    h.config.set("edit.context_lines", 5);
    h.config.set("gestures.dwell_ms", 120);
    h.propose.mockReturnValue({
      result: Promise.resolve(
        JSON.stringify({
          edits: [{ file, startLine: 18, endLine: 18, replacement: "const line18 = true;" }],
        }),
      ),
      cancel: vi.fn(),
    });
    await h.actions.run("voice.toggle");
    h.look(18, 60);
    h.look(19, 120);
    expect(h.voice.state.get()).toMatchObject({ phase: "recording", region: { fromGaze: false } });
    h.look(17, 180);
    expect(h.voice.state.get()).toEqual({
      phase: "recording",
      region: { file, startLine: 16, endLine: 20, fromGaze: true },
    });
    h.look(29, 240);
    h.look(0, 300);
    await h.actions.run("voice.toggle");
    expect(h.propose).toHaveBeenCalledExactlyOnceWith({
      instruction: "Enable the flag.",
      context: {
        file,
        language: "typescript",
        startLine: 16,
        endLine: 20,
        focusLine: 18,
        lines: lines.slice(15, 20),
        symbols: ["line16", "line17", "line18", "line19", "line20"],
      },
    });
    expect(h.voice.state.get().phase).toBe("review");
    expect(h.apply).not.toHaveBeenCalled();
    await h.actions.run("edit.reject");

    h.finish.mockResolvedValueOnce("Again.");
    await h.submit();
    expect(h.propose.mock.calls[1]).toEqual(h.propose.mock.calls[0]);
    expect(h.voice.state.get().phase).toBe("review");
    h.dispose();
  });

  it("uses the current cursor fallback when tracking is interrupted and clears selection on cancel", async () => {
    const h = harness(Array.from({ length: 30 }, () => before).join("\n"));
    h.config.set("edit.context_lines", 5);
    h.config.set("gestures.dwell_ms", 120);
    await h.actions.run("voice.toggle");
    h.look(20, 60);
    h.look(20, 120);
    h.look(0, 140, 0);
    h.look(20, 190);
    h.look(20, 250);
    await h.actions.run("voice.toggle");
    expect(h.propose.mock.lastCall?.[0].context).toMatchObject({ startLine: 1, endLine: 5 });
    expect(h.propose.mock.lastCall?.[0].context).not.toHaveProperty("focusLine");
    await h.actions.run("edit.reject");
    await h.actions.run("voice.toggle");
    h.look(20, 310);
    h.look(20, 370);
    h.look(20, 430);
    expect(h.voice.state.get()).toMatchObject({ phase: "recording", region: { fromGaze: true } });
    await h.actions.run("voice.cancel");
    expect(h.voice.state.get()).toEqual({ phase: "idle" });
    await h.submit();
    expect(h.propose.mock.lastCall?.[0].context).toMatchObject({ startLine: 1, endLine: 5 });
    expect(h.propose.mock.lastCall?.[0].context).not.toHaveProperty("focusLine");
    h.dispose();
  });

  it("requires a fresh double blink over the dwelled approval target", async () => {
    const h = harness();
    const proposed = vi.fn();
    const accepted = vi.fn();
    h.bus.on("edit.proposed", proposed);
    h.bus.on("edit.accepted", accepted);
    await h.submit();
    const state = h.voice.state.get();
    if (state.phase !== "review") throw new Error("Expected a proposal.");
    const { id } = state.proposal;
    expect(proposed).toHaveBeenCalledOnce();
    expect(h.apply).not.toHaveBeenCalled();
    await h.actions.run("edit.accept", { editId: id });
    expect(h.apply).not.toHaveBeenCalled();

    const control = registerDwellTargets(h, {
      targetAt: () => id,
      available: () => h.voice.state.get().phase === "review",
      highlight: vi.fn(),
      confirm: (editId) => h.run("edit.accept", { editId, approval: gestureApproval }),
    });
    const lock = (targetLocked: boolean) =>
      h.gaze.diagnostics.update((current) => ({ ...current, targetLocked }));
    lock(true);
    h.bus.emit({ type: "gesture", name: "double_blink", t: 0 });
    expect(h.apply).not.toHaveBeenCalled();
    lock(false);
    for (let t = 100; t <= 700; t += 100) {
      h.bus.emit({ type: "gaze", x: 1, y: 1, confidence: 1, t });
    }
    expect(h.apply).not.toHaveBeenCalled();
    lock(true);
    h.bus.emit({ type: "gesture", name: "double_blink", t: 900 });
    expect(h.apply).toHaveBeenCalledOnce();
    expect(h.apply).toHaveBeenCalledWith(expect.objectContaining({ after }));
    expect(accepted).toHaveBeenCalledOnce();
    expect(h.report).not.toHaveBeenCalled();
    control.dispose();
    h.dispose();
  });

  it("retries invalid output, rejects without applying, and handles the spoken retry", async () => {
    const h = harness();
    h.propose.mockReturnValueOnce({ result: Promise.resolve("{}"), cancel: vi.fn() });
    await h.submit();
    expect(h.propose).toHaveBeenCalledTimes(2);
    expect(h.voice.state.get().phase).toBe("review");
    await h.actions.run("edit.reject");
    expect(h.apply).not.toHaveBeenCalled();
    h.finish.mockResolvedValueOnce("Again.");
    await h.submit();
    expect(h.propose).toHaveBeenCalledTimes(3);
    expect(h.propose).toHaveBeenLastCalledWith(
      expect.objectContaining({ instruction: "Enable the flag." }),
    );
    h.dispose();
  });

  it("refuses an approval if the editor snapshot is stale", async () => {
    const h = harness();
    await h.submit();
    const state = h.voice.state.get();
    if (state.phase !== "review") throw new Error("Expected a proposal.");
    h.isCurrent.mockReturnValue(false);
    await expect(
      h.actions.run("edit.accept", { editId: state.proposal.id, approval: gestureApproval }),
    ).rejects.toThrow("file changed");
    expect(h.apply).not.toHaveBeenCalled();
    expect(h.voice.state.get().phase).toBe("idle");
    h.dispose();
  });

  it("cancels capture on camera stop and ignores its late transcript", async () => {
    const h = harness();
    let finish = (_text: string): void => {};
    h.finish.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await h.actions.run("voice.toggle");
    const pending = h.actions.run("voice.toggle");
    h.gaze.state.update((current) => ({ ...current, camera: "off" }));
    expect(h.cancel).toHaveBeenCalledOnce();
    finish("Enable the flag.");
    await pending;
    expect(h.voice.state.get().phase).toBe("idle");
    expect(h.propose).not.toHaveBeenCalled();
    h.dispose();
  });
});

describe("cloud edit routing", () => {
  it("routes a selection above the configured local line budget", async () => {
    const h = harness(`${before}\nconst other = 2;`);
    h.setCloudEnabled(true);
    h.config.set("edit.cloud.local_max_lines", 1);
    await h.submit();
    expect(h.propose).not.toHaveBeenCalled();
    expect(h.proposeCloud).toHaveBeenCalledOnce();
    h.dispose();
  });

  it("keeps complex requests local until enabled and then uses the cloud for refactors", async () => {
    const h = harness();
    h.finish.mockResolvedValue("Refactor the flag declaration.");
    await h.submit();
    expect(h.propose).toHaveBeenCalledOnce();
    expect(h.proposeCloud).not.toHaveBeenCalled();
    await h.actions.run("edit.reject");
    expect(h.proposeCloud).not.toHaveBeenCalled();

    h.setCloudEnabled(true);
    await h.submit();
    expect(h.propose).toHaveBeenCalledOnce();
    expect(h.proposeCloud).toHaveBeenCalledOnce();
    const state = h.voice.state.get();
    if (state.phase !== "review") throw new Error("Expected a cloud proposal.");
    expect(state.proposal.route).toBe("cloud");
    await h.actions.run("edit.accept", { editId: state.proposal.id });
    expect(h.apply).not.toHaveBeenCalled();
    await h.actions.run("edit.accept", { editId: state.proposal.id, approval: gestureApproval });
    expect(h.apply).toHaveBeenCalledOnce();
    h.dispose();
  });

  it("escalates one time after failed validation, with the same bounded context", async () => {
    const h = harness();
    h.setCloudEnabled(true);
    h.propose.mockImplementation(() => ({ result: Promise.resolve("{}"), cancel: vi.fn() }));
    await h.submit();
    expect(h.propose).toHaveBeenCalledTimes(2);
    expect(h.proposeCloud).toHaveBeenCalledExactlyOnceWith(h.propose.mock.calls[0]![0]);
    expect(h.voice.state.get()).toMatchObject({ phase: "review", proposal: { route: "cloud" } });
    await h.actions.run("edit.reject");
    expect(h.voice.state.get().phase).toBe("idle");
    expect(h.proposeCloud).toHaveBeenCalledOnce();
    expect(h.apply).not.toHaveBeenCalled();
    h.dispose();
  });

  it("replaces a rejected local proposal and gives the cloud diff its own approval", async () => {
    const h = harness();
    h.setCloudEnabled(true);
    const rejected = vi.fn();
    h.bus.on("edit.rejected", rejected);
    await h.submit();
    const local = h.voice.state.get();
    if (local.phase !== "review") throw new Error("Expected a local proposal.");
    expect(local.proposal.route).toBe("local");
    expect(h.proposeCloud).not.toHaveBeenCalled();
    await h.actions.run("edit.reject");
    const cloud = h.voice.state.get();
    if (cloud.phase !== "review") throw new Error("Expected a cloud proposal.");
    expect(cloud.proposal.route).toBe("cloud");
    expect(cloud.proposal.id).not.toBe(local.proposal.id);
    expect(rejected).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ editId: local.proposal.id }),
    );
    await h.actions.run("edit.accept", { editId: local.proposal.id, approval: gestureApproval });
    expect(h.apply).not.toHaveBeenCalled();
    h.dispose();
  });

  it("discards a late cloud result on disable and dismisses local review without escalating", async () => {
    const h = harness();
    h.setCloudEnabled(true);
    await h.submit();
    await h.actions.run("voice.cancel");
    expect(h.proposeCloud).not.toHaveBeenCalled();

    h.finish.mockResolvedValue("Refactor the flag declaration.");
    let finishProposal = (_text: string): void => {};
    const result = new Promise<string>((resolve) => {
      finishProposal = resolve;
    });
    const cancel = vi.fn();
    h.proposeCloud.mockReturnValue({ result, cancel });
    await h.submit();
    expect(h.voice.state.get()).toMatchObject({ phase: "generating", route: "cloud" });
    h.setCloudEnabled(false);
    finishProposal(response);
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledOnce();
    expect(h.voice.state.get().phase).toBe("idle");
    expect(h.apply).not.toHaveBeenCalled();
    h.dispose();
  });
});
