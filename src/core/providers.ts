import type { Dispose } from "./dispose";

export interface ProviderRegistry<T> {
  current(name: string): T | undefined;
  entries(): Array<[string, T]>;
  register(name: string, provider: T): Dispose;
  onChange(listener: () => void): Dispose;
}

/** Later registrations override the active provider. Disposing restores the previous one. */
export function createProviderRegistry<T>(): ProviderRegistry<T> {
  type Registration = { provider: T };
  const registrations = new Map<string, Registration[]>();
  const listeners = new Set<() => void>();
  const current = (name: string) => registrations.get(name)?.at(-1)?.provider;

  function notify(): void {
    for (const listener of [...listeners]) listener();
  }

  return {
    current,
    entries() {
      return [...registrations].flatMap(([name, stack]) => {
        const active = stack.at(-1);
        return active ? [[name, active.provider]] : [];
      });
    },
    register(name, provider) {
      const previous = current(name);
      const registration = { provider };
      const stack = registrations.get(name) ?? [];
      stack.push(registration);
      registrations.set(name, stack);
      if (previous !== provider) notify();
      return () => {
        const index = stack.indexOf(registration);
        if (index === -1) return;
        const previous = current(name);
        stack.splice(index, 1);
        if (stack.length === 0) registrations.delete(name);
        if (previous !== current(name)) notify();
      };
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
