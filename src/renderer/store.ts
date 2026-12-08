import { useCallback, useSyncExternalStore } from "react";
import type { ConfigKey, ConfigSchema, ConfigStore } from "../core/config";
import type { Dispose } from "../core/dispose";

/** A minimal external store, so state changed by actions can drive React. */
// Function-valued properties rather than methods: React receives `get` and `subscribe` detached.
export interface Store<T> {
  get: () => T;
  update: (change: (current: T) => T) => void;
  subscribe: (listener: () => void) => Dispose;
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    update(change) {
      const next = change(state);
      if (Object.is(next, state)) return;
      state = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get);
}

export function useConfigValue<S extends ConfigSchema, K extends ConfigKey<S>>(
  config: ConfigStore<S>,
  key: K,
): S[K] {
  const subscribe = useCallback(
    (onChange: () => void) => config.onChange(key, onChange),
    [config, key],
  );
  return useSyncExternalStore(subscribe, () => config.get(key));
}
