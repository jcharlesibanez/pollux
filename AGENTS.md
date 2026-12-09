# AGENTS.md — Pollux

Guidance for AI coding agents (and humans) working on this repository. Read this before writing code. If something here conflicts with a direct instruction from the maintainer, follow the maintainer and suggest updating this file.

## What Pollux is

Pollux is a code editor you can use **without your hands**. You navigate with your eyes and face (gaze, dwell, blinks, head pose) through a webcam, and you change code by speaking: your speech is transcribed, an LLM turns it into a structured edit, and you approve the diff with a gesture.

It is also meant to be **deeply riceable and hackable**: the look is fully themeable, and the behavior is scriptable in Lua, in the spirit of Emacs and Neovim rather than a sandboxed extension API.

- License: **GPL-3.0-or-later**
- Primary platform: **Linux (Arch + Hyprland, Wayland)**. macOS and Windows come later.
- Status: MVP implementation. Arch/Hyprland hardware validation is pending.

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
│       └── gaze/          # gaze actions, calibration controls and debug overlay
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

The renderer's gaze runtime uses the core provider registries. A `GazeProvider` registered as
`gaze` supplies in-memory face observations to the tracker. Face gesture detector factories
register by gesture name. The next gaze session uses the current registrations, including any
overrides. The tracker emits the existing `gaze` and `gesture` events. Gaze coordinates are
viewport CSS pixels, and confidence 0 clears the last point.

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
- **Calibration** must be quick, testable with practice buttons, and reachable anytime by gesture.
- **Keep the UI thread free:** run face tracking in a Web Worker where possible.
- **The debug overlay is a first-class feature.** It shows the gaze point, live blendshape values, detector states and thresholds. Keep it working; it's how tuning happens.
- Agents can't feel whether timings are right. **Don't change default thresholds or timings** unless asked; if you think one is wrong, say so and explain why.

`gaze.start` begins a provider session on request and opens calibration once the provider is
ready. Nine steady fixations fit a map and anchor head compensation to the measured center pose.
The fitter uses curved terms and extra per-eye and eyelid geometry when they improve held-out
predictions. A center fixation with optional head movement fits a bounded pose correction.
With enough change in viewing distance, calibration also fits a screen map from the intersection
of each eye's estimated 3D ray with an approximate camera-facing plane. Four separate fixations
verify the result before saving it, and a missed check can be retried. The 3D map competes with
the other fits at those checks. It falls back to a conventional map if the eye rays are unusable
or disagree during tracking.
The next screen uses practice buttons and the same dwell and double-blink gesture as the workspace.
**Calibrate gaze** and the default long blink open practice, redo the dots from practice, or cancel
dot collection. The default sustained left wink stops capture.

The fit projects into the current viewport through window moves and resizes at the same scale.
The built-in provider saves the fit and bounded learned offsets in the local app profile,
matched to the camera and display. A legacy profile can serve as a fallback during its first
verification upgrade. Steady, confirmed practice and assisted navigation selections refine the
offsets. Explorer rows contribute vertical corrections. Profile storage contains fit parameters,
the reference pose, verification error and aggregate corrections. Camera frames stay in memory.

The MediaPipe provider samples fresh video independently of compositor notifications and keeps
one frame in flight to a worker. Hidden or unfocused windows pause inference and clear
transient gaze state. Inference resumes on return and reconnects the live stream if playback
stalls. The model, WebAssembly and license notices ship locally.

The opt-in feedback recorder observes the existing gaze events and tracking diagnostics.
The trusted main frame can request snapshots of its own Pollux window during a bounded
recording. The renderer encodes those snapshots and a numeric eye readout in memory.
Screen capture pauses in the background. Raw webcam frames, audio, and transcripts stay
out of the recording. The in-app save action writes the video and timestamped JSON to an
archive under the user's Downloads folder.

The default `wink_right` binding runs `gaze.clutch.toggle` after a sustained wink. The clutch
starts off, requires valid calibration to enable, and emits the existing `clutch` event on state
changes. `gaze.clutch.release` turns it off. The active Monaco editor listens for `gaze` and
`clutch` and invokes the registered `scroll.up` or `scroll.down` action with a positive `pixels`
argument for consecutive samples in the same edge zone. Zone height comes from the theme and
maximum speed comes from the config.

The **Open folder** and **Open…** controls use `folder.open.double_blink.action` after dwell.
The primary folder buttons and practice buttons have an adjustable acquisition margin.
The default `folder.open` action opens Pollux's accessible folder chooser for gaze and voice.
The main process tracks the current folder and only lists subfolder names until **Open this
folder** is confirmed. Pointer clicks use the system picker.

The calibrated explorer displays large rows and page controls. It emits the existing `dwell`
event after a gaze stays on a target for `gestures.dwell_ms`. A detector can publish a target
lock in the gaze diagnostics while a confirmation is in progress. The double-blink detector
locks before the first blink distorts gaze and keeps the lock through its `gesture` event.
It measures the bilateral closing interval and requires a fully closed sample in each blink.
A missing observation within an active lock preserves the candidate until tracking returns or
the existing blink or tracking timeout expires.
While the eyes close or the confirmation lock is active, the tracker keeps the last cursor
position visible and pauses gaze samples so they cannot scroll or advance dwell. The cursor
also stays held for `gaze.blink_settle_ms` after the eyes reopen. Confirmed actions still run
on the second reopening. The explorer runs the configured `gestures.double_blink.action`
with the locked `targetId`. The
default `explorer.open` action opens files through `file.open`, toggles directories, and pages
the tree. Target IDs use `explorer:entry:<workspace-relative path>`, `explorer:previous`, and
`explorer:next`.

**Jump to line** snapshots the visible Monaco lines into broad bands. Dwell and double blink
to choose a band, then repeat on a large label to move the cursor to its model line. The
overlay uses `--pollux-target-min-size` and the existing dwell timing. Its confirmation
routes through `editor.jump.double_blink.action`, which defaults to `editor.jump.activate`
with a `targetId` of `jump:open`, `jump:region:<index>`, `jump:line:<line number>`,
`jump:more`, `jump:back`, or `jump:cancel`. The overlay suspends gaze scrolling and other
dwell targets. Model or viewport changes close the overlay so a label stays tied to the
line the user saw.

## Voice and LLM edits

Voice commands use a persistent microphone opt-in, short utterances detected from the audio
stream, and a warm local Whisper server. The `speech` provider emits final `voice` events through
the renderer's command listener. The interpreter ranks the enabled controls on the current
screen or top dialog using their labels and aliases. A close match prompts for more detail.
After each step, a spoken sequence resolves against the new screen. Controls use their existing
action handlers, and path requests use `folder.open` and `file.open` with the same spoken name
resolution as the picker. Command audio stays in memory and goes only to loopback.
**Pause listening** ends capture and stops the warm process. During an explicit voice edit the
recording owns the microphone and can recognize a separate **Finish instruction** phrase. The
command listener resumes at the diff review. Approval still requires a confirm gesture.

**Edit pipeline:** voice clutch → local transcript → context → model → structured edit → validation → diff review → approve or reject.

- **Context:** send the gaze-selected region or the cursor fallback, the file's language, and nearby symbol names. Don't send whole files unless needed.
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

The renderer's voice runtime registers the built-ins as `speech` and `model` providers.
Dwell and double blink on **Record instruction** to open the voice clutch, then repeat on
**Finish** to stop microphone capture and send the recording for local transcription. The
transcript is emitted as an existing final `voice` event. The edit workflow snapshots the
active Monaco model at the start of recording. During recording, a dwell over Monaco code
uses `edit.context.dwell_action` to select and highlight a bounded region. The dwell target
ID is `editor:region:<start line>:<end line>`, and the default `edit.context.select` action
takes a 1-based model line. Use `gestures.dwell_ms`, `edit.context_lines`, and
`edit.context_chars` to tune selection. The chosen region stays selected when gaze moves
back to the recording control. The model receives the region and its focus line, or the
cursor region if no gaze selection was made. Invalid proposals are retried locally within
the configured limit.

The review uses the existing edit lifecycle events. Dwell on **Apply to session** and
double blink after the diff appears to approve it. Long blink rejects it. While another
voice operation is active, long blink cancels that operation. Record again and say “again”
to retry the last instruction with its original region for the same file version. Approved changes use Monaco's
undo stack and remain in memory while switching files within the workspace. The spoken
“undo” command runs `edit.undo`. Current edits are session drafts.

The main process sends in-memory PCM WAV to a whisper.cpp server bound to loopback. The edit
recorder starts a one-shot child. The command listener keeps a child for its session. The main
process stops children on cancellation, renderer reload, or quit. The Ollama adapter checks for
a locally installed model before sending the edit request to loopback. The renderer accesses
both services through typed IPC.

The model router uses the registered `model` and `model.cloud` providers. The latter is
available only after the user enables cloud edits for the window through `edit.cloud.toggle`.
`edit.cloud.local_max_lines` and `edit.cloud.route_terms` determine which bounded requests
start with the cloud provider. Exhausted local validation retries and an explicit rejection
of a local proposal can also route to cloud. `voice.cancel` dismisses a review without
escalation. A replacement proposal has a new edit ID and requires its own approval.

The built-in cloud provider uses the OpenAI Responses API from the main process. It imports
`OPENAI_API_KEY` from an explicitly configured `POLLUX_OPENAI_KEY_FILE`, encrypts it with
Electron `safeStorage`, and exposes only configuration and opt-in status through IPC.
The main process refuses cloud requests without a current window opt-in and aborts uploads
on disable or reload. Only the bounded text edit request goes to OpenAI, with `store: false`.

## Theming (ricing)

- Every color, font, size, radius, spacing, blur, and animation duration is a CSS custom property, defined in `defaults/theme.css`.
- The user's `~/.config/pollux/theme.css` loads last and overrides anything.
- Theme files hot-reload on save.
- **No hardcoded colors or sizes in components.** Gaze UI (the gaze dot, dwell ring, labels, diff view, status bar) is themeable like everything else.

## Lua config and plugins

- User config lives at `~/.config/pollux/init.lua` (following XDG), with `defaults/init.lua` as a reference. Local `require` modules are loaded from `lua/` in the same directory.
- The Lua API lives under a global `pollux` table:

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
- Trusted user Lua runs with access to the renderer's JavaScript environment via `js`. Keep Electron's OS boundary intact and load scripts from the user config directory, never opened workspaces or remote sources.
- Lua is initialized once per renderer. The user theme is watched separately and reapplied to running Monaco editors and diffs. Both paths use narrow IPC from the trusted main frame.
- `gaze` uses `start(sink)` and returns a session with `stop()` and optional `ready`. Send `{t, face}` through `sink.frame`, or `sink.error` on failure. `t` uses the renderer's `performance.now()` and `face` is `nil` when tracking is lost.
- `speech` uses `start(onError)` and returns `finish()`, `cancel()`, and optional `ready`. `model` and `model.cloud` use `propose(request)` and return `result` and `cancel()`. Speech text and model JSON can be strings or promises.
- `gesture:<name>` takes a factory. It receives the detector options and returns `frame(frame)`, `reset()`, and optional `state` and `locksTarget` values or getter functions.
- Once people depend on a public API, treat it as stable. Breaking changes need a note in `CHANGELOG.md` and a migration hint.

## Electron security

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` for renderers.
- The preload exposes a minimal, typed IPC surface. No generic "run anything" channel.
- Never load remote content into an app window.
- Ask for camera and microphone access only when the relevant feature is turned on, and show clearly when each is active.
- The built renderer and its workers load from `pollux://app/`, with a content security policy
  that limits connections to that origin. Electron grants video only to the trusted main frame
  during an opted-in gaze session. Microphone permission is granted independently to that frame
  only while an opted-in audio capture is being acquired. Reloading the frame clears both grants.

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
