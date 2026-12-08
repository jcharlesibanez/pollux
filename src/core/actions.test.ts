import { describe, expect, it, vi } from "vitest";
import { UnknownActionError, createActionRegistry } from "./actions";

describe("action registry", () => {
  it("runs a registered action with its arguments", async () => {
    const actions = createActionRegistry();
    const handler = vi.fn();
    actions.register("file.open", handler);

    await actions.run("file.open", { path: "src/app.ts" });

    expect(handler).toHaveBeenCalledWith({ args: { path: "src/app.ts" } });
  });

  it("passes empty arguments when none are given", async () => {
    const actions = createActionRegistry();
    const handler = vi.fn();
    actions.register("folder.open", handler);

    await actions.run("folder.open");

    expect(handler).toHaveBeenCalledWith({ args: {} });
  });

  it("rejects unknown actions", async () => {
    const actions = createActionRegistry();

    await expect(actions.run("nope")).rejects.toBeInstanceOf(UnknownActionError);
  });

  it("propagates handler failures to the caller", async () => {
    const actions = createActionRegistry();
    actions.register("broken", () => Promise.reject(new Error("disk on fire")));

    await expect(actions.run("broken")).rejects.toThrow("disk on fire");
  });

  it("lets a later registration replace a built-in, and restores it on dispose", async () => {
    const actions = createActionRegistry();
    const builtIn = vi.fn();
    const user = vi.fn();
    actions.register("buffer.next", builtIn);
    const disposeUser = actions.register("buffer.next", user);

    await actions.run("buffer.next");
    expect(user).toHaveBeenCalledTimes(1);
    expect(builtIn).not.toHaveBeenCalled();

    disposeUser();
    await actions.run("buffer.next");
    expect(builtIn).toHaveBeenCalledTimes(1);
  });

  it("forgets a name once every registration is disposed", () => {
    const actions = createActionRegistry();
    const dispose = actions.register("scroll.down", vi.fn());
    expect(actions.has("scroll.down")).toBe(true);

    dispose();
    dispose();

    expect(actions.has("scroll.down")).toBe(false);
    expect(actions.names()).toEqual([]);
  });

  it("lists names in a stable order", () => {
    const actions = createActionRegistry();
    actions.register("scroll.down", vi.fn());
    actions.register("buffer.next", vi.fn());

    expect(actions.names()).toEqual(["buffer.next", "scroll.down"]);
  });

  it("refuses empty names", () => {
    const actions = createActionRegistry();

    expect(() => actions.register(" ", vi.fn())).toThrow(TypeError);
  });
});
