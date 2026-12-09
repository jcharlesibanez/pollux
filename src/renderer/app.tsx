import { CodeEditor } from "./editor/code-editor";
import { FeedbackReview } from "./feedback/feedback-controls";
import { GazeControls } from "./gaze/gaze-controls";
import type { Runtime } from "./runtime";
import { useStore } from "./store";
import { Explorer } from "./ui/explorer";
import { FolderPicker } from "./ui/folder-picker";
import { OpenFolderButton } from "./ui/open-folder-button";
import { StatusBar } from "./ui/status-bar";
import { createPortal } from "react-dom";
import { activeDialog } from "./voice/available-controls";

export function App({ runtime }: { runtime: Runtime }) {
  const state = useStore(runtime.state);
  const { workspace, file } = state;
  const folderPicker = useStore(runtime.folderPicker);
  const voice = useStore(runtime.voice.commands);
  const dialog = voice.error ? activeDialog() : undefined;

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
          <CodeEditor runtime={runtime} root={workspace.root} path={file.path} text={file.text} />
        ) : workspace ? (
          <p className="empty-state__hint">Choose a file in the explorer.</p>
        ) : (
          <div className="empty-state">
            <h1 className="empty-state__title">Pollux</h1>
            <OpenFolderButton runtime={runtime} welcome />
          </div>
        )}
      </main>
      <StatusBar {...state} voice={voice} />
      <GazeControls runtime={runtime} />
      {folderPicker ? <FolderPicker runtime={runtime} picker={folderPicker} /> : null}
      <FeedbackReview runtime={runtime} />
      {dialog && !folderPicker && voice.error
        ? createPortal(
            <p className="voice-screen-prompt" role="status">
              {voice.error}
            </p>,
            dialog,
          )
        : null}
    </div>
  );
}
