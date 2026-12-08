import { describe, expect, it, vi } from "vitest";
import { ConfigError, createConfigStore } from "./config";

const defaults = {
  "gestures.dwell_ms": 600,
  "explorer.ignored": [".git"],
  "debug.overlay": false,
  "voice.language": "en",
};

function store(onError = vi.fn()) {
  return createConfigStore(defaults, { onError });
}

describe("config store", () => {
  it("starts from the defaults", () => {
    expect(store().get("gestures.dwell_ms")).toBe(600);
  });

  it("stores new values and notifies listeners of that key only", () => {
    const config = store();
    const onDwell = vi.fn();
    const onOverlay = vi.fn();
    config.onChange("gestures.dwell_ms", onDwell);
    config.onChange("debug.overlay", onOverlay);

    config.set("gestures.dwell_ms", 750);

    expect(config.get("gestures.dwell_ms")).toBe(750);
    expect(onDwell).toHaveBeenCalledWith(750);
    expect(onOverlay).not.toHaveBeenCalled();
  });

  it("does not notify when the value is unchanged", () => {
    const config = store();
    const listener = vi.fn();
    config.onChange("gestures.dwell_ms", listener);

    config.set("gestures.dwell_ms", 600);

    expect(listener).not.toHaveBeenCalled();
  });

  it("resets a key to its default", () => {
    const config = store();
    config.set("voice.language", "es");

    config.reset("voice.language");

    expect(config.get("voice.language")).toBe("en");
  });

  it("rejects unknown keys", () => {
    const config = store();

    // Lua callers are untyped, so the runtime check must hold even when the types don't.
    expect(() => config.set("gestures.nope" as "gestures.dwell_ms", 1)).toThrow(ConfigError);
    expect(() => config.get("nope" as "gestures.dwell_ms")).toThrow(ConfigError);
  });

  it.each([
    ["gestures.dwell_ms", "600"],
    ["gestures.dwell_ms", Number.NaN],
    ["debug.overlay", 1],
    ["explorer.ignored", ".git"],
    ["explorer.ignored", [1, 2]],
    ["voice.language", null],
  ])("rejects %s = %j", (key, value) => {
    const config = store();

    expect(() => config.set(key as "gestures.dwell_ms", value as number)).toThrow(ConfigError);
  });

  it("accepts lists whose items match the default's items", () => {
    const config = store();

    config.set("explorer.ignored", ["dist", "out"]);

    expect(config.get("explorer.ignored")).toEqual(["dist", "out"]);
  });

  it("stops notifying after dispose", () => {
    const config = store();
    const listener = vi.fn();
    const dispose = config.onChange("debug.overlay", listener);

    dispose();
    config.set("debug.overlay", true);

    expect(listener).not.toHaveBeenCalled();
  });

  it("keeps notifying other listeners when one throws", () => {
    const onError = vi.fn();
    const config = store(onError);
    const failure = new Error("bad listener");
    const after = vi.fn();
    config.onChange("debug.overlay", () => {
      throw failure;
    });
    config.onChange("debug.overlay", after);

    config.set("debug.overlay", true);

    expect(onError).toHaveBeenCalledWith(failure, "debug.overlay");
    expect(after).toHaveBeenCalledWith(true);
  });
});
