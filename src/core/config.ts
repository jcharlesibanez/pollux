import type { Dispose } from "./dispose";

export type ConfigValue = string | number | boolean | readonly ConfigValue[];

/** Flat map of dotted keys, e.g. `"gestures.dwell_ms"`, matching `pollux.config.set` in Lua. */
export type ConfigSchema = Readonly<Record<string, ConfigValue>>;

export type ConfigKey<S extends ConfigSchema> = keyof S & string;

export interface ConfigStore<S extends ConfigSchema> {
  get<K extends ConfigKey<S>>(key: K): S[K];
  /** Throws `ConfigError` for unknown keys and for values whose kind differs from the default. */
  set<K extends ConfigKey<S>>(key: K, value: S[K]): void;
  reset<K extends ConfigKey<S>>(key: K): void;
  onChange<K extends ConfigKey<S>>(key: K, handler: (value: S[K]) => void): Dispose;
}

export interface ConfigStoreOptions {
  /** Receives anything a change handler throws, so one faulty handler can't block the rest. */
  onError: (error: unknown, key: string) => void;
}

export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

type Kind = "string" | "number" | "boolean" | "list";

function kindOf(value: unknown): Kind | null {
  if (Array.isArray(value)) return "list";
  if (typeof value === "number") return Number.isFinite(value) ? "number" : null;
  if (typeof value === "string") return "string";
  if (typeof value === "boolean") return "boolean";
  return null;
}

function describeMismatch(expected: ConfigValue, actual: unknown): string | null {
  const expectedKind = kindOf(expected);
  const actualKind = kindOf(actual);
  if (actualKind !== expectedKind)
    return `expects a ${expectedKind}, got ${actualKind ?? "an unsupported value"}`;
  // Lists are checked against the kind of the default's items; an empty default accepts any items.
  if (Array.isArray(expected) && Array.isArray(actual) && expected.length > 0) {
    const itemKind = kindOf(expected[0]);
    if (actual.some((item) => kindOf(item) !== itemKind))
      return `expects a list of ${itemKind} items`;
  }
  return null;
}

/**
 * Creates a config store seeded with `defaults` (shipped in `defaults/config.json`).
 * Values are checked at runtime because they will also arrive from Lua, not just TypeScript.
 */
export function createConfigStore<S extends ConfigSchema>(
  defaults: S,
  { onError }: ConfigStoreOptions,
): ConfigStore<S> {
  const values = new Map<string, ConfigValue>(Object.entries(defaults));
  const listeners = new Map<string, Set<{ handler: (value: never) => void }>>();

  /** Also serves as the check that `key` exists. */
  function defaultFor(key: string): ConfigValue {
    const value = Object.hasOwn(defaults, key) ? defaults[key] : undefined;
    if (value === undefined) throw new ConfigError(`Unknown config key "${key}".`);
    return value;
  }

  function write(key: string, value: ConfigValue): void {
    const previous = values.get(key);
    if (Object.is(previous, value)) return;
    values.set(key, value);
    for (const listener of [...(listeners.get(key) ?? [])]) {
      try {
        (listener.handler as (value: ConfigValue) => void)(value);
      } catch (error) {
        onError(error, key);
      }
    }
  }

  return {
    get(key) {
      defaultFor(key);
      return values.get(key) as S[typeof key];
    },

    set(key, value) {
      const mismatch = describeMismatch(defaultFor(key), value);
      if (mismatch) throw new ConfigError(`Config key "${key}" ${mismatch}.`);
      write(key, value);
    },

    reset(key) {
      write(key, defaultFor(key));
    },

    onChange(key, handler) {
      defaultFor(key);
      let forKey = listeners.get(key);
      if (!forKey) {
        forKey = new Set();
        listeners.set(key, forKey);
      }
      const listener = { handler };
      forKey.add(listener);
      return () => {
        forKey.delete(listener);
      };
    },
  };
}
