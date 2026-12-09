import type { LuaFactory } from "wasmoon";
import defaults from "../../defaults/config.json";
import type { Dispose } from "../core/dispose";
import type { EventType } from "../core/events";
import type { PolluxConfig, Runtime } from "../renderer/runtime";
import type { UserLuaConfig } from "../shared/ipc";
import { registerLuaProvider } from "./providers";
import { luaFunction, luaString, luaTable } from "./values";

const eventTypes: Readonly<Record<EventType, true>> = {
  gaze: true,
  dwell: true,
  gesture: true,
  clutch: true,
  voice: true,
  "edit.proposed": true,
  "edit.accepted": true,
  "edit.rejected": true,
};

const mainProcessSettings = new Set<keyof PolluxConfig>([
  "theme.watch_interval_ms",
  "voice.whisper.command",
  "voice.whisper.startup_ms",
  "voice.whisper.poll_ms",
  "voice.whisper.timeout_ms",
  "voice.commands.search_limit",
  "voice.commands.folder_locations",
  "voice.commands.search_exclude",
  "edit.ollama.port",
  "edit.ollama.model",
  "edit.ollama.max_output_tokens",
  "edit.ollama.timeout_ms",
  "edit.cloud.model",
  "edit.cloud.max_output_tokens",
  "edit.cloud.timeout_ms",
]);

const ipcLimits: ReadonlyMap<keyof PolluxConfig, number> = new Map([
  ["voice.max_recording_ms", defaults["voice.max_recording_ms"]],
  ["voice.commands.max_utterance_ms", defaults["voice.commands.max_utterance_ms"]],
  ["edit.context_chars", defaults["edit.context_chars"]],
  ["edit.response_chars", defaults["edit.response_chars"]],
]);

function configKey(value: unknown): keyof PolluxConfig {
  const key = luaString(value, "Config key");
  if (!Object.hasOwn(defaults, key)) throw new Error(`Unknown config key '${key}'.`);
  return key as keyof PolluxConfig;
}

type LuaRuntime = Pick<Runtime, "actions" | "bus" | "config" | "gaze" | "voice" | "report">;

export async function startUserLua(
  runtime: LuaRuntime,
  { init, modules }: UserLuaConfig,
  factory: LuaFactory,
): Promise<Dispose> {
  await factory.mountFile("/pollux/init.lua", init);
  for (const { path, source } of modules) {
    await factory.mountFile(`/pollux/lua/${path}`, source);
  }
  const lua = await factory.createEngine({ injectObjects: true });
  const { actions, bus, config, report } = runtime;
  const registrations = new Set<Dispose>();
  const originalConfig = new Map<keyof PolluxConfig, PolluxConfig[keyof PolluxConfig]>();
  let closed = false;

  function track(dispose: Dispose): Dispose {
    registrations.add(dispose);
    return () => {
      if (registrations.delete(dispose)) dispose();
    };
  }

  function close(): void {
    if (closed) return;
    closed = true;
    for (const dispose of [...registrations].reverse()) dispose();
    registrations.clear();
    for (const [key, value] of originalConfig) config.set(key, value);
    lua.global.close();
  }

  try {
    lua.global.set("js", globalThis);
    lua.global.set("pollux", {
      config: {
        get: (name: unknown) => structuredClone(config.get(configKey(name))),
        set(name: unknown, value: unknown) {
          const key = configKey(name);
          if (mainProcessSettings.has(key)) throw new Error(`'${key}' is a main-process setting.`);
          const limit = ipcLimits.get(key);
          if (limit !== undefined && typeof value === "number" && value > limit) {
            throw new Error(`'${key}' cannot exceed the built-in IPC limit of ${limit}.`);
          }
          // Wasmoon decodes an empty Lua table as an object even for list-valued settings.
          const next =
            Array.isArray(defaults[key]) &&
            value &&
            typeof value === "object" &&
            !Object.keys(value).length
              ? []
              : value;
          const before = config.get(key);
          config.set(key, next as PolluxConfig[typeof key]);
          if (!originalConfig.has(key)) originalConfig.set(key, before);
        },
      },
      on(name: unknown, handler: unknown) {
        const type = luaString(name, "Event name");
        if (!Object.hasOwn(eventTypes, type)) throw new Error(`Unknown Pollux event '${type}'.`);
        const callback = luaFunction(handler, "Event handler");
        return track(
          bus.on(type as EventType, (event) => {
            void Promise.resolve(callback(structuredClone(event))).catch(report);
          }),
        );
      },
      action: {
        register(name: unknown, handler: unknown) {
          const action = luaString(name, "Action name");
          const callback = luaFunction(handler, "Action handler");
          // User actions must still win after an editor or explorer mounts its built-ins.
          return track(
            actions.register(
              action,
              async (context) => {
                await callback(context);
              },
              1,
            ),
          );
        },
        run(name: unknown, args?: unknown) {
          return actions
            .run(
              luaString(name, "Action name"),
              args == null ? {} : luaTable(args, "Action arguments"),
            )
            .catch(report);
        },
      },
      provider: {
        register(name: unknown, implementation: unknown) {
          return track(
            registerLuaProvider(runtime, luaString(name, "Provider name"), implementation),
          );
        },
      },
    });
    lua.doStringSync(
      'package.path = "/pollux/lua/?.lua;/pollux/lua/?/init.lua"; package.cpath = ""',
    );
    await lua.doFile("/pollux/init.lua");
    return close;
  } catch (error) {
    close();
    throw error;
  }
}
