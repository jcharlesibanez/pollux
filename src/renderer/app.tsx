import { CodeEditor } from "./editor/code-editor";
import type { Runtime } from "./runtime";
import { useStore } from "./store";
import { Explorer } from "./ui/explorer";
import { StatusBar } from "./ui/status-bar";

export function App({ runtime }: { runtime: Runtime }) {
  const state = useStore(runtime.state);
  const { workspace, file } = state;

  return (
    <div className="app" data-has-workspace={workspace !== null}>
      {workspace ? (
        <Explorer
          key={workspace.root}
          runtime={runtime}
          workspace={workspace}
          openPath={file?.path ?? null}
        />
      ) : null}
      <main className="app__main">
        {workspace && file ? (
          <CodeEditor root={workspace.root} path={file.path} text={file.text} />
        ) : workspace ? (
          <p className="empty-state__hint">Choose a file in the explorer.</p>
        ) : (
          <div className="empty-state">
            <h1 className="empty-state__title">Pollux</h1>
            <button
              className="button button--large"
              type="button"
              onClick={() => runtime.run("folder.open")}
            >
              Open folder
            </button>
            <p className="empty-state__hint">
              Or start Pollux with a folder: <code>pnpm dev -- ~/code/project</code>
            </p>
          </div>
        )}
      </main>
      <StatusBar {...state} />
    </div>
  );
}
