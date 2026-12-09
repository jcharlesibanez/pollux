import { describe, expect, it, vi } from "vitest";
import { LuaFactory } from "wasmoon";
import defaults from "../../defaults/config.json";
import { createActionRegistry } from "../core/actions";
import { createConfigStore } from "../core/config";
import { createEventBus } from "../core/event-bus";
import { registerGazeActions } from "../renderer/gaze/gaze-actions";
import { createVoiceRuntime } from "../renderer/voice/voice-actions";
import { startUserLua } from "./host";

function harness() {
  const report = vi.fn();
  const actions = createActionRegistry();
  const config = createConfigStore(defaults, { onError: report });
  const bus = createEventBus({ onError: report });
  const gaze = registerGazeActions({
    actions,
    config,
    bus,
    report,
    clearError: vi.fn(),
    run: vi.fn(),
  });
  return { actions, config, bus, gaze, voice: createVoiceRuntime(), report };
}

describe("user Lua", () => {
  it("loads a local module, changes config and maps an event through a registered action", async () => {
    const h = harness();
    const seen = vi.fn();
    h.actions.register("example.observe", seen);
    const rollback = await startUserLua(
      h,
      {
        init: `
        local plugin = require("local.example")
        pollux.config.set("gestures.dwell_ms", 725)
        pollux.config.set("explorer.ignored", {})
        pollux.action.register("example.dispatch", plugin.dispatch)
        pollux.on("gesture", function(event)
          pollux.action.run("example.dispatch", { name = event.name })
        end)
      `,
        modules: [
          {
            path: "local/example.lua",
            source: `
        return { dispatch = function(ctx)
          return pollux.action.run("example.observe", { gesture = ctx.args.name })
        end }
      `,
          },
        ],
      },
      new LuaFactory(),
    );
    const lateBuiltIn = vi.fn();
    h.actions.register("example.dispatch", lateBuiltIn);
    expect(h.config.get("gestures.dwell_ms")).toBe(725);
    expect(h.config.get("explorer.ignored")).toEqual([]);
    h.bus.emit({ type: "gesture", name: "wink_left", t: 1 });
    expect(seen).toHaveBeenCalledExactlyOnceWith({ args: { gesture: "wink_left" } });
    expect(lateBuiltIn).not.toHaveBeenCalled();
    expect(h.report).not.toHaveBeenCalled();
    rollback();
    expect(h.config.get("gestures.dwell_ms")).toBe(defaults["gestures.dwell_ms"]);
    h.bus.emit({ type: "gesture", name: "wink_left", t: 2 });
    await h.actions.run("example.dispatch");
    expect(seen).toHaveBeenCalledOnce();
    expect(lateBuiltIn).toHaveBeenCalledOnce();
  });

  it("registers providers in the same registries as built-ins", async () => {
    const h = harness();
    const rollback = await startUserLua(
      h,
      {
        init: `
        pollux.provider.register("gaze", { start = function(sink)
          sink.frame({ t = 12, face = nil })
          return { stop = function() end }
        end })
        pollux.provider.register("speech", { start = function()
          return { finish = function() return "Synthetic speech" end, cancel = function() end }
        end })
        pollux.provider.register("model", { propose = function(request)
          return { result = Promise.resolve(request.instruction .. " fixture"), cancel = function() end }
        end })
        pollux.provider.register("gesture:custom", function()
          local locked = false
          return {
            frame = function(frame) locked = frame.t > 10; return locked end,
            locksTarget = function() return locked end,
            reset = function() locked = false end
          }
        end)
      `,
        modules: [],
      },
      new LuaFactory(),
    );
    const frame = vi.fn();
    const gaze = h.gaze.providers.current("gaze")!;
    const session = gaze.start({ frame, error: vi.fn() });
    await session.ready;
    expect(frame).toHaveBeenCalledExactlyOnceWith({ t: 12, face: null });
    session.stop();
    const speech = h.voice.speech.current("speech")!.start(vi.fn());
    await expect(speech.finish()).resolves.toBe("Synthetic speech");
    const model = h.voice.models.current("model")!.propose({
      instruction: "Test",
      context: {
        file: "x.ts",
        language: "typescript",
        startLine: 1,
        endLine: 1,
        lines: ["x"],
        symbols: [],
      },
    });
    await expect(model.result).resolves.toBe("Test fixture");
    expect(h.gaze.detectors.current("custom")).toBeDefined();
    rollback();
    expect(h.voice.models.current("model")).toBeUndefined();
    expect(h.gaze.detectors.current("custom")).toBeUndefined();
  });

  it("rolls back a failing startup script", async () => {
    const h = harness();
    await expect(
      startUserLua(
        h,
        {
          init: `
      pollux.config.set("gestures.dwell_ms", 725)
      pollux.action.register("temporary", function() end)
      error("fixture startup error")
    `,
          modules: [],
        },
        new LuaFactory(),
      ),
    ).rejects.toThrow("fixture startup error");
    expect(h.actions.has("temporary")).toBe(false);
    expect(h.config.get("gestures.dwell_ms")).toBe(defaults["gestures.dwell_ms"]);
  });

  it("keeps built-in IPC limits and service settings in the main process", async () => {
    const h = harness();
    const close = await startUserLua(
      h,
      {
        init: `
        assert(not pcall(pollux.config.set, "voice.whisper.command", "another-server"))
        assert(not pcall(pollux.config.set, "voice.max_recording_ms", 31000))
        pollux.config.set("voice.max_recording_ms", 10000)
      `,
        modules: [],
      },
      new LuaFactory(),
    );
    expect(h.config.get("voice.max_recording_ms")).toBe(10000);
    close();
  });
});
