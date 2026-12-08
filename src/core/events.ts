/**
 * Every input in Pollux becomes one of these events on the event bus.
 *
 * Events are plain serializable data (no class instances, no functions) so they can cross
 * IPC and be handed to Lua unchanged. `t` is a monotonic timestamp in milliseconds.
 * When you add an event type here, document it in the Lua API as well.
 */
export type BuiltInGestureName = "double_blink" | "long_blink" | "wink_left" | "wink_right";

// User-registered detectors may emit their own gesture names. `string & {}` keeps editor
// completion for the built-in names instead of collapsing the union to plain `string`.
export type GestureName = BuiltInGestureName | (string & {});

export type PolluxEvent =
  | { type: "gaze"; x: number; y: number; confidence: number; t: number }
  | { type: "dwell"; targetId: string; x: number; y: number; t: number }
  | { type: "gesture"; name: GestureName; t: number }
  | { type: "clutch"; active: boolean; t: number }
  | { type: "voice"; text: string; final: boolean; t: number }
  | { type: "edit.proposed"; editId: string; t: number }
  | { type: "edit.accepted"; editId: string; t: number }
  | { type: "edit.rejected"; editId: string; t: number };

export type EventType = PolluxEvent["type"];

export type EventOfType<T extends EventType> = Extract<PolluxEvent, { type: T }>;
