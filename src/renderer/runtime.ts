import defaults from "../../defaults/config.json";
import { createActionRegistry, type ActionArgs, type ActionRegistry } from "../core/actions";
import { createConfigStore, type ConfigStore } from "../core/config";
import { createEventBus, type EventBus } from "../core/event-bus";
import type { PolluxBridge, WorkspaceInfo } from "../shared/ipc";
import { describeError } from "./errors";
import { createStore, type Store } from "./store";
import { registerWorkspaceActions } from "./workspace-actions";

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
  /** Runs an action and reports failures in the UI instead of throwing. */
  run: (action: string, args?: ActionArgs) => void;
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
  const runtime: Runtime = {
    bus: createEventBus({ onError: report }),
    actions,
    config: createConfigStore(defaults, { onError: report }),
    state,
    bridge,
    run: (action, args) => void actions.run(action, args).catch(report),
    report,
  };

  // Built-ins go through the same registry user code will use, so any of them can be replaced.
  registerWorkspaceActions(runtime);

  bridge.workspace
    .current()
    .then((workspace) => {
      if (workspace) state.update((current) => ({ ...current, workspace }));
    })
    .catch(report);

  return runtime;
}
