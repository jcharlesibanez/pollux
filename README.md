# Pollux

A code editor you can use without your hands. You navigate with your eyes and face (gaze, dwell, blinks, head pose) through a webcam, and change code by speaking: your speech is transcribed, a language model turns it into a structured edit, and you approve the diff with a gesture.

Pollux is also meant to be riceable and hackable: every color, font and size is a CSS custom property, and behavior will be scriptable in Lua.

**Status:** MVP implementation. Pollux uses webcam gaze to navigate the file explorer, scroll
and jump within files, and review voice edits. The Arch/Hyprland hardware check is pending.
See the roadmap in [AGENTS.md](AGENTS.md).

## Running it

Needs Node ≥ 22.12 and pnpm (`corepack enable pnpm`).

```sh
pnpm install
pnpm dev                 # or: pnpm dev -- ~/code/some-project
```

Linux (Arch + Hyprland) is the primary platform; macOS and Windows come later.

## Using gaze

Select **Calibrate gaze** to start the camera. Follow the nine dots and hold your gaze on each
until its ring fills. When the center dot returns, keep looking at it while leaning a little
closer or farther if comfortable. This gives Pollux data to estimate where each eye points in
3D and project it onto the screen. Pollux compares the fits on four separate dots and asks you
to retry a dot if the prediction is too far away.

In **Test your gaze**, look at the center of **Open folder**, **Choose file**, or **Next page**
and double blink when it highlights. The practice screen shows the verification error in pixels,
the **3D gaze fit** label if the projection was selected, and the measured offset for steady
confirmations. Select **Done** to return to the editor.

Use **Calibrate gaze** or hold a long blink to reopen practice. **Redo dots** starts a fresh fit.
A long blink also starts the dots from practice and cancels dot collection while it is running.
A sustained left wink stops the camera.

Pollux resumes tracking with the current fit when you return to the window. It saves the fit
and small corrections from confirmed practice or assisted selections in its local app profile.
**Reset learning** clears those corrections. Set `gaze.learning.enabled` to `false` to disable the
corrections and their updates. The cursor size uses `--pollux-gaze-dot-size` and the extra targeting
range uses `gaze.target_radius_px`. [Default settings](defaults/config.json) · [Default theme](defaults/theme.css)

After calibration, look at **Open folder** until it highlights and double blink. In the chooser,
use the same gesture on a subfolder or **Parent folder** to navigate. Confirm **Open this folder**
to open the folder shown in the header. **Open…** in the explorer uses the same gaze controls.

With a workspace open and gaze calibrated, look at a file until its row highlights, then blink
twice to open it. Use the same gesture on a directory to expand or collapse it, or on **Next
page** and **Previous page** to reach more rows. Look away to clear the highlight before
confirming. Each blink can take up to 450 ms, with up to 700 ms between them. The cursor holds
its position through confirmation, then waits 250 ms after the eyes reopen before resuming.
Adjust these timings with `gestures.double_blink.max_blink_ms`,
`gestures.double_blink.max_open_ms`, and `gaze.blink_settle_ms`.
Set `gestures.double_blink.close_threshold` in your `init.lua` to tune how strongly both
eyes must register as closed for a double blink. It inherits the eye-hold closure threshold
at `0`. Other gestures use their eye-hold settings.

With a file open and gaze calibrated, hold a right wink and reopen your eye to enable gaze
scrolling. Look into the highlighted top or bottom band of the editor. Scrolling speeds up
toward the edge and pauses when you look back at the center or tracking is lost. Repeat the
right wink to turn it off. Recalibrating, stopping the camera, or leaving the window also turns
it off. The `gaze.scroll.max_speed_px_per_sec` setting controls the maximum speed and
`--pollux-scroll-zone-size` controls the height of the bands. [Default settings](defaults/config.json) · [Default theme](defaults/theme.css)

To move the cursor to a visible line, look at **Jump to line** until it highlights, then
double blink. Confirm the broad band containing the line, then confirm the label with its
line number and code preview. Use **More lines** if the region spans several pages. To back
out, choose **Back to regions** and **Cancel**, or press Escape. Gaze scrolling pauses while
the overlay is open. Mouse and keyboard also work with the jump controls.

The camera starts only on request. MediaPipe processes frames in memory on a worker, and its model
and WebAssembly files ship with Pollux. The gaze pipeline works offline. The runtime and model are
Apache-2.0 licensed. [Model source and license details](src/renderer/gaze/assets/README.md).

## Recording gaze feedback

Use **Record feedback** in the gaze controls, then reproduce the issue. The recording captures
the Pollux window and adds a strip with eye measurements, blink scores, cursor coordinates, and
tracking state. Camera images and audio stay out of the bundle. Recording can start before
calibration. Eye samples appear once you start gaze tracking.

Mark **Worked** or **Problem** as you go. Select **Stop recording** to preview the clip and
add a description. **Save feedback** writes a ZIP to `Downloads/Pollux Feedback`. Share the
ZIP or its local path when you want someone to look at it. The recording stays in memory until
you save. Screen capture pauses while Pollux is in the background, and recording stops after
two minutes by default.

The bundle contains `screen.webm` and `gaze.json`. The JSON records settings, eye and cursor
measurements, eyelid geometry, calibration, dwell targets, gestures, action requests, window
focus changes, and markers. Times are milliseconds from the start of the recording. Cursor coordinates use
viewport CSS pixels. Screen-frame entries map those coordinates to the recorded picture.

## Voice commands

Install `whisper-server` and download a local ggml model such as `ggml-base.en.bin`. Set
`POLLUX_WHISPER_MODEL` to the model's path, or put `ggml-base.en.bin` in
`$XDG_DATA_HOME/pollux/whisper` (by default `~/.local/share/pollux/whisper`). Pollux looks for
`whisper-server` in the same directory and on your PATH. `POLLUX_WHISPER_SERVER` overrides the
executable. [whisper.cpp server](https://github.com/ggml-org/whisper.cpp/tree/master/examples/server) · [Whisper model files](https://github.com/ggml-org/whisper.cpp/tree/master/models)

Choose **Enable voice commands** once and allow microphone access if prompted. Pollux remembers
your choice and listens while the window is open, including in the background. It keeps Whisper
ready on your machine and runs commands when you finish speaking. Say **Pause listening** or
choose **Pause voice commands** to turn the microphone off.

Describe the control or result you want. Pollux compares your words with the enabled controls
on the current screen. For example, “bring up the folder chooser” opens the picker, where you
can say a listed folder’s name. If several controls match, Pollux shows their names. Say the
part that distinguishes the one you want. Use “then” to chain steps across screens.

| Say | Result |
|---|---|
| “Open folder” | Opens Pollux's folder picker. Say “enter folder Projects”, “parent folder”, or “open this folder” to use it. |
| “Open folder Pollux” | Opens a named folder. Pollux checks the current location, home, and common project locations. You can also say a path. |
| “Go to file alpha” | Opens a matching file in the workspace. Add the extension or relative path if the name is shared. |
| “Open folder Pollux and go to file alpha” | Opens the folder and then looks for the file inside it. |

You can phrase navigation naturally. “Open the dot agents folder”, “open the agents folder”,
and “agents folder” all find `.agents` when it is the matching folder. Pollux checks the
current picker or workspace first and prefers an exact spelling when both names exist.
“Take me to the agents folder, then the instructions file” chains the two steps.

Say “slash”, “dot”, “dash”, and “underscore” when speaking a path, for example
“go to file source slash alpha dot T S”. Voice navigation runs locally with Whisper. The
microphone switches to the edit recording when you choose **Record instruction**. With voice
commands enabled, say “Finish instruction” as a separate phrase to submit the recording. You can
use voice to navigate the review and use the confirmation gesture to apply the diff.

## Using voice edits

Start a local Ollama server with cloud features disabled and pull the coding model. Pollux
defaults to `qwen2.5-coder:7b` on port `11434`. You can override those with
`POLLUX_OLLAMA_MODEL` and `POLLUX_OLLAMA_PORT`. Use the model's full local name including
the tag. [Ollama cloud settings](https://docs.ollama.com/faq#how-do-i-disable-ollama-s-cloud-features) · [Qwen2.5-Coder](https://ollama.com/library/qwen2.5-coder)

```sh
# Start the server in one terminal.
OLLAMA_NO_CLOUD=1 ollama serve

# In another terminal, pull the model and open a project.
ollama pull qwen2.5-coder:7b
POLLUX_WHISPER_MODEL=/path/to/ggml-base.en.bin pnpm dev -- ~/code/project
```

1. Calibrate gaze and open a file. Look at **Record instruction** until it highlights, then
   double blink. When the control says **Microphone on**, look at the code you want to change
   until the region highlights, then say your instruction, such as “change this to return
   an empty list.” Dwell on another region to change the selection. Pollux uses the cursor
   region if you don't select one with gaze.
2. Look at **Finish** and double blink to release the microphone and propose an edit. A long
   blink cancels an in-progress request. Pollux keeps the selected region while you look at
   the finish control.
3. Review the diff. Look at **Apply to session** and double blink to apply it, or use a long
   blink to reject it. Use **Record again** and say “again” to retry the same instruction on
   the original region.
   Record “undo” to undo the most recent approved change in the current file.

Approved edits remain in the current workspace session. Closing the workspace or quitting Pollux
discards the session drafts.

## Optional cloud edits

Cloud edits start off in each window. To configure OpenAI, put `OPENAI_API_KEY` in a private env
file such as `.env.pollux.local`, then open Pollux with its path.

```sh
POLLUX_OPENAI_KEY_FILE="$PWD/.env.pollux.local" pnpm dev -- ~/code/project
```

With a file open, choose **Enable cloud edits**. You can dwell and double blink on the control
after calibration. Pollux imports the key into Electron `safeStorage` using the system keyring.
On later launches, omit `POLLUX_OPENAI_KEY_FILE` to use the encrypted copy. The env file is only
needed for import. The model defaults to `gpt-5-mini` and can be changed with `POLLUX_OPENAI_MODEL`.

With cloud edits enabled, requests such as refactors can go directly to OpenAI. Short edits start
with Ollama. If local validation retries are exhausted, or you choose **Reject and try OpenAI**
on a local diff, Pollux asks OpenAI for a new proposal. Choose **Dismiss** to close the local
review without escalation. Both sources use the same gesture-confirmed diff review.

The OpenAI request contains the transcribed instruction, the bounded code region, and its
workspace-relative file and symbol context. Camera frames and microphone audio stay on the
machine. Pollux sends `store: false` with each request. OpenAI’s API data controls describe
the applicable retention settings. [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)

## Lua and themes

Pollux reads configuration from `$XDG_CONFIG_HOME/pollux` or, by default, `~/.config/pollux`.
Put your script in `init.lua` and restart Pollux after editing it. Place local plugins under
`lua/`. For example, `require("my_plugin")` loads `lua/my_plugin.lua` or `lua/my_plugin/init.lua`.
Pollux starts from the shipped settings. [Lua example](defaults/init.lua) · [Default settings](defaults/config.json)

Set the built-in Whisper, Ollama, and OpenAI executables or models with the environment
variables above. The main process enforces the shipped audio, context, and response size ceilings.

| Lua API | Use |
|---|---|
| `pollux.config.get(key)` and `pollux.config.set(key, value)` | Read and update a known config key. Settings that initialize a provider take effect when its next session starts. |
| `pollux.on(event, handler)` | Subscribe to `gaze`, `dwell`, `gesture`, `clutch`, `voice`, `edit.proposed`, `edit.accepted`, or `edit.rejected`. The handler receives the event fields. |
| `pollux.action.register(name, handler)` and `pollux.action.run(name, args)` | Register or override an action and invoke it through the registry. The handler receives `ctx.args`. |
| `pollux.provider.register(name, implementation)` | Register or replace `gaze`, `speech`, `model`, `model.cloud`, or `gesture:<name>`. |

Registrations return a function you can call to dispose of them. Lua handlers can return a
JavaScript promise, and `init.lua` can await one with `:await()`. The `js` global gives trusted
scripts access to the renderer's JavaScript environment. Treat installed Lua scripts as local
application code. Pollux only loads them from the user config directory. [Event fields](src/core/events.ts)

For a theme, add CSS custom properties to `theme.css` in the same directory. Pollux applies
them after its defaults and reloads the UI, Monaco editor, and diff styling on save.

```css
:root {
  --pollux-accent: #b1a7f5;
  --pollux-editor-font-size: 17px;
}
```

See the shipped theme for the full list of properties. [Default theme](defaults/theme.css)

## Contributing

Read [AGENTS.md](AGENTS.md) first. It covers the principles, the architecture and the rules for gaze and gesture work, and it applies to humans as much as to coding agents.

## License

[GPL-3.0-or-later](LICENSE)
