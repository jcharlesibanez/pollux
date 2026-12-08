import type { AppState } from "../runtime";

export function StatusBar({ workspace, file, error }: AppState) {
  return (
    <footer className="status-bar">
      <span className="status-bar__location">
        {workspace
          ? file
            ? `${workspace.name} / ${file.path}`
            : workspace.name
          : "No folder open"}
      </span>
      {error ? (
        <span className="status-bar__error" role="alert">
          {error}
        </span>
      ) : null}
    </footer>
  );
}
