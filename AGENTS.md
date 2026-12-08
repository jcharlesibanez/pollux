# AGENTS.md — Pollux

Guidance for AI coding agents (and humans) working on this repository. Read this before writing code. If something here conflicts with a direct instruction from the maintainer, follow the maintainer and suggest updating this file.

## What Pollux is

Pollux is a code editor you can use **without your hands**. You navigate with your eyes and face (gaze, dwell, blinks, head pose) through a webcam, and you change code by speaking: your speech is transcribed, an LLM turns it into a structured edit, and you approve the diff with a gesture.

It is also meant to be **deeply riceable and hackable**: the look is fully themeable, and the behavior is scriptable in Lua, in the spirit of Emacs and Neovim rather than a sandboxed extension API.

- License: **GPL-3.0-or-later**
- Primary platform: **Linux (Arch + Hyprland, Wayland)**. macOS and Windows come later.
- Status: pre-MVP

## Core principles

These are non-negotiable. If a change would violate one, stop and ask.

1. **No hands required.** Every feature must be reachable with gaze, gestures, and voice alone. Keyboard and mouse may *also* work, but never be the only way.
2. **Never apply an LLM edit without explicit approval.** Every model-generated change is shown as a diff and needs a confirm gesture. No exceptions, no "auto-apply" shortcuts.
3. **Dogfood the public API.** Built-in features (file explorer, gesture detectors, model router, themes) are registered through the same API that user Lua configs use. No private back doors. If a built-in can't be replaced by user code, that's a bug.
4. **Everything flows through the event bus.** Inputs emit events; actions subscribe to them. Modules never call each other's internals directly.
5. **Tuning lives in config, not code.** Thresholds, timings, and sizes (dwell time, blink duration, cooldowns, target sizes) are config values with defaults in `defaults/`. Never hardcode them.
6. **Predictable UI.** Nothing on screen moves unless the user caused it. Gaze-heavy interfaces become exhausting when things jump around.
7. **Local-first and private.** Camera frames never leave the machine and are never written to disk (unless debug recording is explicitly turned on). Audio and code go to the cloud only through a cloud provider the user has configured and enabled.

## Tech stack

| Area | Choice |
|---|---|
| App shell | Electron (bundled Chromium, for reliable webcam/WebGL/WASM on Linux) |
| Language | TypeScript, `strict` mode |
| UI | React (function components + hooks) |
| Editor engine | Monaco |
| Face/gaze tracking | MediaPipe Face Landmarker (`@mediapipe/tasks-vision`), blendshapes + landmarks |
| Speech-to-text | Local Whisper server (default: whisper.cpp), spawned by the main process |
| Local LLM | Ollama, ~7B coding model by default |
| Cloud LLM | Pluggable provider behind the model router; off by default |
| User config/plugins | Lua, embedded via wasmoon |
| Build | electron-vite |
| Package manager | pnpm |
| Tests | Vitest |
| Lint/format | ESLint + Prettier |

**Ask before adding any new dependency.** Every dependency must be GPL-3.0-compatible (MIT, BSD, Apache-2.0 and similar are fine). Note the license in the PR or commit message.

Vite bundles everything the renderer uses, so those packages go in `devDependencies`. `dependencies` is only for modules the main process loads at runtime.

## Commands

Needs Node ≥ 22.12 and pnpm. `corepack enable pnpm` provides the version pinned in `package.json`. Electron downloads its binary the first time it runs.

```sh
pnpm install              # install dependencies
pnpm dev                  # run Pollux in development with hot reload
pnpm dev -- ~/code/app    # same, opening a folder at startup
pnpm test                 # run Vitest
pnpm lint                 # ESLint + Prettier check (Markdown is formatted by hand)
pnpm typecheck            # tsc over the whole repo, then once per layer (see below)
pnpm build                # production build into out/
pnpm preview              # run the production build
```

Before saying a task is done, run `pnpm lint`, `pnpm typecheck` and `pnpm test`, and report the results.

## Repository layout

```
pollux/
├── AGENTS.md
├── LICENSE
├── defaults/              # shipped defaults: config.json, theme.css, init.lua, gestures config
├── src/
│   ├── main/              # Electron main: filesystem, child processes (whisper, ollama), IPC
│   ├── preload/           # minimal, typed IPC bridge
│   ├── shared/            # the IPC contract: channel names and payload types
│   ├── core/              # event bus, registries (actions, providers), config store
│   ├── input/
│   │   ├── gaze/          # MediaPipe provider, calibration, smoothing, head-pose correction
│   │   ├── gestures/      # detectors: blink, wink, double blink, dwell, clutch
│   │   └── voice/         # speech provider clients
│   ├── llm/               # edit format, validation, model router, local/cloud clients
│   ├── lua/               # wasmoon host and the pollux.* Lua API bindings
│   └── renderer/
│       ├── editor/        # Monaco wrapper, applying edits, diff review
│       ├── ui/            # large-target components, status bar, labels overlay
│       └── debug/         # debug overlay (gaze dot, blendshapes, thresholds)
└── tests/                 # fixtures (e.g. recorded blendshape sequences) and cross-module tests
```

Unit tests sit next to the code they test as `*.test.ts`.

**Dependency rule:** `core/` imports nothing from `renderer/`, `main/`, React or Electron. `input/` and `llm/` depend only on `core/` interfaces. This keeps the core testable and the providers swappable.

This rule is enforced mechanically. ESLint's `no-restricted-imports` blocks the forbidden imports. `pnpm typecheck` checks `core/` with no DOM or Node types (`tsconfig.core.json`), main and preload without the DOM (`tsconfig.node.json`), and the renderer without Node (`tsconfig.web.json`). The root `tsconfig.json` covers everything, for editors and tests.

## Architecture

### Event bus

All input becomes typed events on a single bus. Example shapes:

```ts
type PolluxEvent =
  | { type: "gaze"; x: number; y: number; confidence: number; t: number }
  | { type: "dwell"; targetId: string; x: number; y: number; t: number }
  | { type: "gesture"; name: GestureName; t: number }   // "double_blink" | "long_blink" | "wink_left" | ...
  | { type: "clutch"; active: boolean; t: number }
  | { type: "voice"; text: string; final: boolean; t: number }
  | { type: "edit.proposed" | "edit.accepted" | "edit.rejected"; editId: string; t: number };
```

- Events are plain serializable data (no class instances, no functions) so they can cross IPC and reach Lua.
- `t` is a monotonic timestamp in ms.
- Add new event types in `core/events.ts`, then document them in the Lua API.

### Providers

Large subsystems are interfaces with swappable implementations, registered in `core/`:

- `GazeProvider`: webcam/MediaPipe now; dedicated IR trackers or an EEG headset later.
- `GestureDetector`: each gesture is its own detector that consumes raw signals and emits `gesture` events.
- `SpeechProvider`: local Whisper by default.
- `ModelRouter`: decides local vs. cloud for each request.

A new input device or model should be a new provider, never special-case code in the UI.

### Actions

User-facing operations (`scroll.down`, `buffer.next`, `explorer.open`, `edit.accept`, ...) are named actions in a registry. Gestures and voice commands map to action names, and those mappings live in config.

## Gaze and gesture rules

This is the hardest and most important part of Pollux. Be careful here.

- **Midas touch:** looking at something must never trigger it by itself. Use a clutch (a toggle gesture or held gesture), dwell + confirm, or both.
- **Blinks:** people blink involuntarily ~15–20 times a minute. A single plain blink is **never** a command. Use double blinks, long blinks, or one-eye winks held for a minimum duration.
- **Lock the target before the blink.** Gaze jumps during a blink, so freeze the dwell target when the confirm gesture starts, not when it's detected.
- **Hysteresis and cooldowns on every detector.** Separate on/off thresholds, plus a cooldown after firing, so gestures don't flicker or double-fire.
- **Smooth gaze** (e.g. a One Euro filter) and correct for head pose. Expose smoothing parameters in config.
- **Target size follows gaze accuracy.** Webcam gaze error is several degrees. Default minimum gaze target: about 3 cm on screen (~110 px at 96 DPI), adjustable, ideally derived from the calibration error estimate.
- **Two-step selection for fine targets:** look at a region, then pick from large labels (in the style of flash.nvim or hop.nvim). Never require hitting a single line or character directly with gaze.
- **Calibration** (look at 5 dots) must be quick and reachable anytime by gesture.
- **Keep the UI thread free:** run face tracking in a Web Worker where possible.
- **The debug overlay is a first-class feature.** It shows the gaze point, live blendshape values, detector states and thresholds. Keep it working; it's how tuning happens.
- Agents can't feel whether timings are right. **Don't change default thresholds or timings** unless asked; if you think one is wrong, say so and explain why.

## Voice and LLM edits

**Pipeline:** speech (only while the voice clutch is held) → transcript → context → model → structured edit → validation → diff review → approve or reject.

- **Context:** send the gaze-selected region (or the cursor region before gaze targeting exists), the file's language, and nearby symbol names. Don't send whole files unless needed.
- **Edit format:** models return structured edits, never a whole rewritten file:

  ```json
  { "edits": [ { "file": "src/app.ts", "startLine": 12, "endLine": 18, "replacement": "..." } ] }
  ```

  Validate before showing: line ranges exist, the file matches, the JSON parses. If an edit fails validation, retry or escalate; never apply it partially.
- **Apply through Monaco edit operations** so undo works normally.
- **Review controls (defaults, configurable):** double blink = accept, long blink = reject, saying "again" = retry.
- **Default routing:**
  - Local: small single-region edits (around 20 lines or fewer), renames, simple loops, wrapping code.
  - Cloud (only if enabled): edits touching several functions or files, refactors, questions about code.
  - Escalate to cloud automatically when the local edit fails validation or the user rejects it, but only if cloud is enabled.
- Store API keys with Electron `safeStorage`. Never log keys, transcripts or code sent to cloud providers.

## Theming (ricing)

- Every color, font, size, radius, spacing, blur, and animation duration is a CSS custom property, defined in `defaults/theme.css`.
- The user's `~/.config/pollux/theme.css` loads last and overrides anything.
- Theme files hot-reload on save.
- **No hardcoded colors or sizes in components.** Gaze UI (the gaze dot, dwell ring, labels, diff view, status bar) is themeable like everything else.

## Lua config and plugins

- User config lives at `~/.config/pollux/init.lua` (following XDG), with `defaults/init.lua` as a reference.
- The Lua API lives under a global `pollux` table. Intended shape:

  ```lua
  pollux.config.set("gestures.dwell_ms", 600)

  pollux.on("gesture", function(e)
    if e.name == "wink_left" then
      pollux.action.run("buffer.prev")
    end
  end)

  pollux.action.register("my.thing", function(ctx) ... end)
  pollux.provider.register("gaze", my_gaze_provider)
  ```

- Built-in features use this same API (see principle 3).
- User Lua has full access by design; this is a hacker's editor. Document that clearly, and never quietly widen access for remote or downloaded code.
- Once people depend on a public API, treat it as stable. Breaking changes need a note in `CHANGELOG.md` and a migration hint.

## Electron security

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` for renderers.
- The preload exposes a minimal, typed IPC surface. No generic "run anything" channel.
- Never load remote content into an app window.
- Ask for camera and microphone access only when the relevant feature is turned on, and show clearly when each is active.

## Code conventions

- TypeScript `strict`; no `any` without a comment explaining why.
- Named exports. kebab-case file names; PascalCase for React components and types.
- Keep modules small and single-purpose; prefer pure functions in `core/`, `input/` and `llm/`.
- Put tests next to logic that can be tested without a camera: detectors take recorded blendshape sequences as input, and the router and edit validation are pure functions.
- Comments explain *why*, not *what*.

## How agents should work here

- **Ask when unsure** about product behavior, UX feel, or scope. Don't guess at how a gesture should feel.
- **Ask before:** adding dependencies, changing the event schema or the Lua API, changing default thresholds, or anything that sends data off the machine.
- Keep changes small and focused, one concern per change.
- Don't hardcode anything that principle 5 says belongs in config.
- When you change the architecture, update this file in the same change.
- Report honestly: say what you ran, what passed, and what you couldn't test (for example, anything that needs a real webcam).

## MVP roadmap

1. Scaffold: Electron + React + Monaco; open a folder and show a file.
2. Gaze: MediaPipe provider, calibration, smoothing, debug overlay.
3. Edge-zone scrolling with gaze.
4. File explorer with large targets, dwell to highlight, double blink to open.
5. Voice → local model → structured edit → diff review → accept/reject by gesture (using the cursor region as context).
6. Gaze as context: "change this" refers to the region being looked at.
7. Label overlay for jumping within a file.
8. Cloud model provider and router.
9. Lua config layer and theme hot reload exposed to users. The event bus and registries exist from step 1, so this is mostly bindings.

## Not in scope yet

- Typing arbitrary text by gaze (voice and the LLM handle text).
- EEG input. It will be a future `GazeProvider`/`GestureDetector`, so keep the interfaces general enough for it.
- Real-time collaboration, a plugin marketplace, mobile.

## Glossary

- **Dwell:** looking at a target for a set time to highlight it.
- **Clutch:** a gesture that switches gaze or voice control on or off, so ordinary looking and talking don't trigger anything.
- **Midas touch:** the failure mode where everything you look at gets activated.
- **Provider:** a swappable implementation of a subsystem (gaze, speech, model routing).
- **Gaze region:** the block of lines the user is looking at, used as context for voice edits.
