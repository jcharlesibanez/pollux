import type { PolluxBridge } from "../shared/ipc";

declare global {
  interface Window {
    /** Set by the preload script; see `src/shared/ipc.ts`. */
    readonly polluxBridge: PolluxBridge;
  }
}

export {};
