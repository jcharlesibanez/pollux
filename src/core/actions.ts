import type { Dispose } from "./dispose";

/** Arguments arrive from config, Lua and voice, so handlers must check them at runtime. */
export type ActionArgs = Readonly<Record<string, unknown>>;

export interface ActionContext {
  args: ActionArgs;
}

export type ActionHandler = (context: ActionContext) => void | Promise<void>;

export interface ActionRegistry {
  /**
   * Registers a named action. The most recent registration at the highest priority wins.
   * Disposing a registration brings back the one it replaced.
   */
  register(name: string, handler: ActionHandler, priority?: number): Dispose;
  has(name: string): boolean;
  names(): string[];
  /** Rejects with `UnknownActionError` when nothing is registered under `name`. */
  run(name: string, args?: ActionArgs): Promise<void>;
}

export class UnknownActionError extends Error {
  override readonly name = "UnknownActionError";

  constructor(readonly action: string) {
    super(`No action is registered as "${action}".`);
  }
}

interface Registration {
  handler: ActionHandler;
  priority: number;
}

export function createActionRegistry(): ActionRegistry {
  // Each name keeps a stack of registrations; the top one is active.
  const stacks = new Map<string, Registration[]>();

  return {
    register(name, handler, priority = 0) {
      if (name.trim() === "") throw new TypeError("Action names must not be empty.");
      const registration: Registration = { handler, priority };
      const stack = stacks.get(name) ?? [];
      const previous = stack.findLastIndex((entry) => entry.priority <= priority);
      stack.splice(previous + 1, 0, registration);
      stacks.set(name, stack);
      return () => {
        const index = stack.indexOf(registration);
        if (index === -1) return;
        stack.splice(index, 1);
        if (stack.length === 0) stacks.delete(name);
      };
    },

    has(name) {
      return stacks.has(name);
    },

    names() {
      return [...stacks.keys()].sort();
    },

    async run(name, args = {}) {
      const registration = stacks.get(name)?.at(-1);
      if (!registration) throw new UnknownActionError(name);
      await registration.handler({ args });
    },
  };
}
