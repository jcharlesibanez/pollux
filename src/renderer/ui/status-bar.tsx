import type { AppState } from "../runtime";
import type { VoiceCommandState } from "../voice/voice-command-actions";

export function StatusBar({
  workspace,
  file,
  error,
  voice,
}: AppState & { voice: VoiceCommandState }) {
  return (
    <footer className="status-bar">
      <span className="status-bar__location">
        {workspace
          ? file
            ? `${workspace.name} / ${file.path}`
            : workspace.name
          : "No folder open"}
      </span>
      {voice.phase === "listening" ? (
        <span role="status">Microphone on · Listening locally</span>
      ) : null}
      {voice.error || error ? (
        <span className="status-bar__error" role="alert">
          {voice.error || error}
        </span>
      ) : null}
    </footer>
  );
}
