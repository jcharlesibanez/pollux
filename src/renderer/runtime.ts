import defaults from "../../defaults/config.json";
import { createActionRegistry, type ActionArgs, type ActionRegistry } from "../core/actions";
import { createConfigStore, type ConfigStore } from "../core/config";
import { createEventBus, type EventBus } from "../core/event-bus";
import type { PolluxBridge, WorkspaceInfo } from "../shared/ipc";
import type { LineJumpView } from "./editor/line-jump";
import { describeError } from "./errors";
import { registerFeedbackActions, type FeedbackRuntime } from "./feedback/feedback-actions";
import { registerGazeActions, type GazeRuntime } from "./gaze/gaze-actions";
import { createStore, type Store } from "./store";
import { createVoiceRuntime, type VoiceRuntime } from "./voice/voice-actions";
import { registerWorkspaceActions, type FolderPickerState } from "./workspace-actions";

export type PolluxConfig = typeof defaults;

export interface OpenFile {
  /** Relative to the workspace root, `/`-separated. */
  path: string;
  text: string;
}

export interface AppState {
  workspace: WorkspaceInfo | null;
  file: OpenFile | null;
  /** The latest failure, shown in the status bar until the next successful action. */
  error: string | null;
}

export interface Runtime {
  bus: EventBus;
  actions: ActionRegistry;
  config: ConfigStore<PolluxConfig>;
  state: Store<AppState>;
  bridge: PolluxBridge;
  gaze: GazeRuntime;
  feedback: FeedbackRuntime;
  voice: VoiceRuntime;
  lineJump: Store<LineJumpView | null>;
  folderPicker: Store<FolderPickerState | null>;
  /** Runs an action and reports failures in the UI instead of throwing. */
  run: (action: string, args?: ActionArgs) => void;
  activateControl: (activate: () => void) => Promise<void>;
  /** Shows a failure in the status bar (and logs it). */
  report: (error: unknown) => void;
}

export function createRuntime(bridge: PolluxBridge): Runtime {
  const state = createStore<AppState>({ workspace: null, file: null, error: null });

  const report = (error: unknown): void => {
    console.error(error);
    state.update((current) => ({ ...current, error: describeError(error) }));
  };

  const actions = createActionRegistry();
  const bus = createEventBus({ onError: report });
  const config = createConfigStore(defaults, { onError: report });
  let controlActions: Promise<void>[] | undefined;
  const run: Runtime["run"] = (action, args) => {
    feedback.recordAction(action, args);
    const result = actions.run(action, args);
    if (controlActions) controlActions.push(result);
    else void result.catch(report);
  };
  async function activateControl(activate: () => void): Promise<void> {
    const started: Promise<void>[] = [];
    const previous = controlActions;
    controlActions = started;
    try {
      activate();
    } finally {
      controlActions = previous;
    }
    await Promise.all(started);
  }
  const voice = createVoiceRuntime();
  const folderPicker = createStore<FolderPickerState | null>(null);
  const gaze = registerGazeActions(
    {
      actions,
      bus,
      clearError: () =>
        state.update((current) => (current.error === null ? current : { ...current, error: null })),
      config,
      report,
      run,
    },
    {
      gestureAction(name, action) {
        const { phase } = voice.state.get();
        if (phase === "idle") return action;
        if (name === "long_blink") {
          return phase === "review"
            ? config.get("edit.review.long_blink.action")
            : config.get("voice.cancel.action");
        }
        return name === "wink_right" ? "" : action;
      },
    },
  );
  const feedback = registerFeedbackActions({
    actions,
    bridge,
    bus,
    config,
    gaze,
    state,
    folderPicker,
  });
  const runtime: Runtime = {
    bus,
    actions,
    config,
    state,
    bridge,
    gaze,
    feedback,
    voice,
    lineJump: createStore<LineJumpView | null>(null),
    folderPicker,
    run,
    activateControl,
    report,
  };

  // Built-ins go through the same registry user code will use, so any of them can be replaced.
  registerWorkspaceActions(runtime);

  let changingCloud = false;
  actions.register("edit.cloud.toggle", async () => {
    if (changingCloud) return;
    const enable = !voice.cloud.get().enabled;
    if (enable && (voice.state.get().phase !== "idle" || !voice.cloud.get().configured)) return;
    changingCloud = true;
    if (!enable) voice.cloud.update((current) => ({ ...current, enabled: false }));
    try {
      const status = await bridge.voice.setCloudEditsEnabled(enable);
      voice.cloud.update(() => status);
    } finally {
      changingCloud = false;
    }
  });
  bridge.voice
    .cloudEditStatus()
    .then((status) => voice.cloud.update(() => status))
    .catch(report);

  bridge.workspace
    .current()
    .then((workspace) => {
      if (workspace) state.update((current) => ({ ...current, workspace }));
    })
    .catch(report);

  return runtime;
}
