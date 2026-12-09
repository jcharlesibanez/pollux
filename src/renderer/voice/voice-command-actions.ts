import type { ActionArgs } from "../../core/actions";
import type { Dispose } from "../../core/dispose";
import { parseVoiceCommands, voiceSteps } from "../../input/voice/commands";
import { rankControls } from "../../input/voice/control-match";
import { describeError } from "../errors";
import type { Runtime } from "../runtime";
import type { VoiceControl, VoiceScreen } from "./available-controls";

export interface VoiceCommandState {
  phase: "off" | "starting" | "listening" | "edit";
  error: string | null;
}

const preferenceKey = "pollux.voice.commands.enabled";

export function registerVoiceCommandActions(
  { actions, bus, config, voice }: Pick<Runtime, "actions" | "bus" | "config" | "voice">,
  storage: Pick<Storage, "getItem" | "setItem">,
  screen: (phrase: string) => VoiceScreen = () => ({ controls: [], scope: "workspace" }),
): Dispose {
  const { commands, speech, state } = voice;
  let enabled = false;
  try {
    enabled = storage.getItem(preferenceKey) === "true";
  } catch {
    // Storage can be unavailable. The switch still works for the running window.
  }

  interface Listener {
    stop?: Dispose;
    timer?: ReturnType<typeof setTimeout>;
    dispatching: boolean;
    waiting?: string[];
    choices?: VoiceControl[];
  }

  let current: Listener | undefined;

  function stopCapture(): void {
    const listener = current;
    current = undefined;
    clearTimeout(listener?.timer);
    listener?.stop?.();
  }

  function publish(phase: VoiceCommandState["phase"], error: string | null = null): void {
    commands.update(() => ({ phase, error }));
  }

  function setPreference(next: boolean): void {
    enabled = next;
    try {
      storage.setItem(preferenceKey, String(next));
    } catch {
      // The microphone lifecycle never depends on saving the preference.
    }
  }

  function pause(error: string | null = null): void {
    setPreference(false);
    stopCapture();
    publish("off", error);
  }

  async function sync(): Promise<void> {
    if (!enabled) return;
    const { phase } = state.get();
    if (phase !== "idle" && phase !== "review") {
      stopCapture();
      publish("edit");
      return;
    }
    if (current) return;
    const provider = speech.current("speech");
    if (!provider?.listen) {
      pause("The current speech provider doesn’t support continuous voice commands.");
      return;
    }

    const listener: Listener = { dispatching: false };
    current = listener;
    publish("starting");
    const fail = (error: unknown) => {
      if (current === listener) pause(describeError(error));
    };
    listener.timer = setTimeout(
      () => fail(new Error("Voice commands couldn’t start.")),
      config.get("voice.whisper.startup_ms") + config.get("voice.microphone.startup_ms"),
    );
    try {
      const session = provider.listen((text) => {
        if (current !== listener || commands.get().phase !== "listening") return;
        bus.emit({ type: "voice", text, final: true, t: performance.now() });
      }, fail);
      listener.stop = session.stop;
      if (current !== listener) listener.stop();
      await session.ready;
      if (current === listener) publish("listening");
    } catch (error) {
      fail(error);
    } finally {
      clearTimeout(listener.timer);
    }
  }

  async function dispatch(listener: Listener, plan: string[]): Promise<void> {
    listener.dispatching = true;
    try {
      for (const [index, phrase] of plan.entries()) {
        if (current !== listener) return;
        const { controls, scope } = screen(phrase);
        const command = parseVoiceCommands(phrase)[0];
        const namedFolder = command?.kind === "folder" && command.name && scope === "picker";
        const score = config.get("voice.commands.match_score");
        const margin = config.get("voice.commands.match_margin");
        const narrowed = controls.filter((control) =>
          listener.choices?.some(
            (choice) => choice.id === control.id && choice.label === control.label,
          ),
        );
        const refinements = rankControls(phrase, narrowed, score, margin);
        const matches = namedFolder
          ? []
          : refinements.length
            ? refinements
            : rankControls(phrase, controls, score, margin);
        if (matches.length > 1) {
          listener.choices = matches;
          const labels = matches
            .slice(0, Math.max(1, config.get("voice.commands.max_choices")))
            .map(({ label, detail }) => (detail ? `${label} (${detail})` : label));
          publish("listening", `Which control? ${labels.join(" · ")}`);
          return;
        }
        delete listener.choices;
        if (matches[0]) {
          await matches[0].run();
          if (index + 1 < plan.length) await afterScreenUpdate();
          continue;
        }
        if (!command || scope === "modal" || (scope === "picker" && command.kind === "file")) {
          if (index > 0) throw new Error("The next step didn’t match an available control.");
          return;
        }
        let action: string;
        let args: ActionArgs;
        switch (command.kind) {
          case "folder":
            action = config.get("voice.commands.folder_action");
            args = command.name ? { source: "voice", name: command.name } : { source: "voice" };
            break;
          case "file":
            action = config.get("voice.commands.file_action");
            args = { source: "voice", name: command.name };
            break;
          case "enter":
          case "picker":
            action = config.get("voice.commands.picker_action");
            args =
              command.kind === "enter"
                ? { source: "voice", name: command.name }
                : { source: "voice", targetId: command.targetId };
            break;
          case "pause":
            return pause();
        }
        if (!action) throw new Error("This voice command is disabled in settings.");
        await actions.run(action, args);
        if (index + 1 < plan.length) await afterScreenUpdate();
      }
      if (current === listener) publish("listening");
    } catch (error) {
      if (current === listener) publish("listening", describeError(error));
    } finally {
      listener.dispatching = false;
      const next = listener.waiting;
      delete listener.waiting;
      if (current === listener && next) void dispatch(listener, next);
    }
  }

  const disposals = [
    actions.register("voice.commands.toggle", () => {
      if (enabled) return pause();
      setPreference(true);
      return sync();
    }),
    bus.on("voice", ({ text, final }) => {
      const listener = current;
      if (!final || !listener || commands.get().phase !== "listening") return;
      const plan = voiceSteps(text);
      if (!plan[0]) return;
      if (plan.length === 1 && parseVoiceCommands(text)[0]?.kind === "pause") return pause();
      if (listener.dispatching) listener.waiting = plan;
      else void dispatch(listener, plan);
    }),
    state.subscribe(() => void sync()),
    speech.onChange(() => {
      stopCapture();
      void sync();
    }),
  ];
  void sync();

  return () => {
    stopCapture();
    for (const dispose of disposals) dispose();
  };
}

function afterScreenUpdate(): Promise<void> {
  if (typeof document === "undefined") return Promise.resolve();
  // A posted task also runs when the app is minimized and animation frames are suspended.
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      port2.close();
      resolve();
    };
    port2.postMessage(null);
  });
}
