import type { Dispose } from "./dispose";

export interface SpeechCapture {
  ready: Promise<void>;
  /** Stops the microphone before transcribing the captured audio. */
  finish(): Promise<string>;
  cancel: Dispose;
}

export interface SpeechProvider {
  start(
    onError: (error: unknown) => void,
    recordingControl?: (text: string) => Dispose | undefined,
  ): SpeechCapture;
  listen?(
    onTranscript: (text: string) => void,
    onError: (error: unknown) => void,
  ): { ready: Promise<void>; stop: Dispose };
}

export interface EditContext {
  file: string;
  language: string;
  startLine: number;
  endLine: number;
  /** The line the user looked at when selecting the region. */
  focusLine?: number;
  lines: string[];
  symbols: string[];
}

export interface EditRequest {
  instruction: string;
  context: EditContext;
}

export interface ModelRouter {
  propose(request: EditRequest): { result: Promise<string>; cancel: Dispose };
}
