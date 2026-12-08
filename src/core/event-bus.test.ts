import { describe, expect, it, vi } from "vitest";
import { createEventBus } from "./event-bus";
import type { PolluxEvent } from "./events";

const blink: PolluxEvent = { type: "gesture", name: "double_blink", t: 1 };

describe("event bus", () => {
  it("delivers events only to handlers of that type", () => {
    const bus = createEventBus({ onError: vi.fn() });
    const onGesture = vi.fn();
    const onVoice = vi.fn();
    bus.on("gesture", onGesture);
    bus.on("voice", onVoice);

    bus.emit(blink);

    expect(onGesture).toHaveBeenCalledWith(blink);
    expect(onVoice).not.toHaveBeenCalled();
  });

  it("stops delivering after dispose, and disposing twice is harmless", () => {
    const bus = createEventBus({ onError: vi.fn() });
    const handler = vi.fn();
    const dispose = bus.on("gesture", handler);

    dispose();
    dispose();
    bus.emit(blink);

    expect(handler).not.toHaveBeenCalled();
  });

  it("treats the same function subscribed twice as two subscriptions", () => {
    const bus = createEventBus({ onError: vi.fn() });
    const handler = vi.fn();
    const first = bus.on("gesture", handler);
    bus.on("gesture", handler);

    first();
    bus.emit(blink);

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("keeps dispatching when a handler throws and reports the error", () => {
    const onError = vi.fn();
    const bus = createEventBus({ onError });
    const failure = new Error("boom");
    const after = vi.fn();
    bus.on("gesture", () => {
      throw failure;
    });
    bus.on("gesture", after);

    bus.emit(blink);

    expect(onError).toHaveBeenCalledWith(failure, blink);
    expect(after).toHaveBeenCalledWith(blink);
  });

  it("does not call handlers added during dispatch until the next event", () => {
    const bus = createEventBus({ onError: vi.fn() });
    const late = vi.fn();
    bus.on("gesture", () => {
      bus.on("gesture", late);
    });

    bus.emit(blink);
    expect(late).not.toHaveBeenCalled();

    bus.emit(blink);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it("does not call a handler disposed earlier in the same dispatch", () => {
    const bus = createEventBus({ onError: vi.fn() });
    const victim = vi.fn();
    let disposeVictim = (): void => undefined;
    bus.on("gesture", () => disposeVictim());
    disposeVictim = bus.on("gesture", victim);

    bus.emit(blink);

    expect(victim).not.toHaveBeenCalled();
  });
});
