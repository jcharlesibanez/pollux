// Theme first: everything after this reads its custom properties.
import "../../defaults/theme.css";
import "./app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { createMediaPipeProvider } from "./gaze/mediapipe-provider";
import { createRuntime } from "./runtime";
import { loadUserSettings } from "./user-settings";
import {
  createCloudModelProvider,
  createLocalModelRouter,
  createLocalSpeechProvider,
} from "./voice/local-providers";
import { registerVoiceCommandActions } from "./voice/voice-command-actions";
import { availableVoiceControls } from "./voice/available-controls";

const container = document.getElementById("root");
if (!container) throw new Error("index.html is missing the #root element.");

const runtime = createRuntime(window.polluxBridge);
runtime.gaze.providers.register(
  "gaze",
  createMediaPipeProvider(runtime.bridge.camera, runtime.config),
);
runtime.voice.speech.register(
  "speech",
  createLocalSpeechProvider(runtime.bridge.voice, runtime.config),
);
runtime.voice.models.register("model", createLocalModelRouter(runtime.bridge.voice));
runtime.voice.models.register("model.cloud", createCloudModelProvider(runtime.bridge.voice));
const unloadUserSettings = loadUserSettings(runtime);
const stopVoiceCommands = registerVoiceCommandActions(
  runtime,
  {
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  },
  (phrase) => availableVoiceControls(runtime, phrase),
);
window.addEventListener("pagehide", () => {
  stopVoiceCommands();
  runtime.feedback.dispose();
  if (runtime.actions.has("voice.cancel")) runtime.run("voice.cancel");
  runtime.run("gaze.stop");
  unloadUserSettings();
});
window.addEventListener("blur", () => {
  if (runtime.actions.has("voice.cancel")) runtime.run("voice.cancel");
  runtime.run("gaze.clutch.release");
});

createRoot(container).render(
  <StrictMode>
    <App runtime={runtime} />
  </StrictMode>,
);
