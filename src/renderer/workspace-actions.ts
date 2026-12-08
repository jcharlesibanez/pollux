import type { Dispose } from "../core/dispose";
import type { Runtime } from "./runtime";

export function registerWorkspaceActions({
  actions,
  bridge,
  state,
}: Pick<Runtime, "actions" | "bridge" | "state">): Dispose[] {
  // When files are opened in quick succession, only the most recent request may win.
  let latestRequest = 0;

  return [
    actions.register("folder.open", async () => {
      const workspace = await bridge.workspace.openFolder();
      if (!workspace) return;
      latestRequest++; // A file still loading from the previous folder must not appear.
      state.update(() => ({ workspace, file: null, error: null }));
    }),

    actions.register("file.open", async ({ args }) => {
      const { path } = args;
      if (typeof path !== "string" || path === "") {
        throw new TypeError('file.open needs a "path" argument relative to the open folder.');
      }
      const request = ++latestRequest;
      const text = await bridge.workspace.readFile(path);
      if (request !== latestRequest) return;
      state.update((current) => ({ ...current, file: { path, text }, error: null }));
    }),
  ];
}
