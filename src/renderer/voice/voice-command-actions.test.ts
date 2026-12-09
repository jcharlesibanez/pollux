import { afterEach, expect, it, vi } from "vitest";
import defaults from "../../../defaults/config.json";
import { createActionRegistry } from "../../core/actions";
import { createConfigStore } from "../../core/config";
import type { Dispose } from "../../core/dispose";
import { createEventBus } from "../../core/event-bus";
import type { SpeechProvider } from "../../core/voice-provider";
import { createVoiceRuntime } from "./voice-actions";
import { registerVoiceCommandActions } from "./voice-command-actions";

let dispose: Dispose | undefined;

function setup(persisted = false) {
  const actions = createActionRegistry();
  const bus = createEventBus({ onError: vi.fn() });
  const config = createConfigStore(defaults, { onError: vi.fn() });
  const voice = createVoiceRuntime();
  const stop = vi.fn();
  const listen = vi.fn<NonNullable<SpeechProvider["listen"]>>(() => ({
    ready: Promise.resolve(),
    stop,
  }));
  voice.speech.register("speech", { start: vi.fn(), listen });
  const storage = { getItem: () => String(persisted), setItem: vi.fn() };
  dispose = registerVoiceCommandActions({ actions, bus, config, voice }, storage);
  return { actions, bus, voice, listen, stop, storage };
}

afterEach(() => dispose?.());

it("dispatches a final spoken chain in order and cancels queued work when paused by voice", async () => {
  const h = setup();
  let opened = () => {};
  const folder = new Promise<void>((resolve) => {
    opened = resolve;
  });
  const openFolder = vi.fn(() => folder);
  const openFile = vi.fn();
  h.actions.register("folder.open", openFolder);
  h.actions.register("file.open", openFile);
  expect(h.listen).not.toHaveBeenCalled();
  await h.actions.run("voice.commands.toggle");

  const [speak] = h.listen.mock.calls[0]!;
  speak("Open folder Project Nova and go to file alpha.");
  expect(openFolder).toHaveBeenCalledExactlyOnceWith({
    args: { source: "voice", name: "Project Nova" },
  });
  expect(openFile).not.toHaveBeenCalled();
  opened();
  await vi.waitFor(
    () =>
      expect(openFile).toHaveBeenCalledExactlyOnceWith({
        args: { source: "voice", name: "alpha" },
      }),
    { interval: 1 },
  );

  speak("Pause listening.");
  speak("Open file bravo.");
  expect(h.stop).toHaveBeenCalledOnce();
  expect(h.voice.commands.get().phase).toBe("off");
  expect(h.storage.setItem).toHaveBeenLastCalledWith("pollux.voice.commands.enabled", "false");
  expect(openFile).toHaveBeenCalledOnce();
});

it("restores opt-in and gives edit recordings exclusive use of the microphone", async () => {
  const h = setup(true);
  const open = vi.fn();
  h.actions.register("folder.open", open);
  await vi.waitFor(() => expect(h.voice.commands.get().phase).toBe("listening"), { interval: 1 });
  const [old] = h.listen.mock.calls[0]!;
  h.voice.state.update(() => ({ phase: "recording", region: null }));
  expect(h.stop).toHaveBeenCalledOnce();
  expect(h.voice.commands.get().phase).toBe("edit");
  old("Open folder.");
  h.bus.emit({ type: "voice", text: "Open folder.", final: true, t: 0 });
  expect(open).not.toHaveBeenCalled();
  h.voice.state.update(() => ({ phase: "idle" }));
  await vi.waitFor(() => expect(h.voice.commands.get().phase).toBe("listening"), { interval: 1 });
  expect(h.listen).toHaveBeenCalledTimes(2);
  h.listen.mock.calls[1]![0]("Open folder.");
  expect(open).toHaveBeenCalledExactlyOnceWith({ args: { source: "voice" } });
});
