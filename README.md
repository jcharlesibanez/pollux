# Pollux

A code editor you can use without your hands. You navigate with your eyes and face (gaze, dwell, blinks, head pose) through a webcam, and change code by speaking: your speech is transcribed, a language model turns it into a structured edit, and you approve the diff with a gesture.

Pollux is also meant to be riceable and hackable: every color, font and size is a CSS custom property, and behavior will be scriptable in Lua.

**Status:** pre-MVP. Right now Pollux opens a folder and shows files. Gaze tracking is next. See the roadmap in [AGENTS.md](AGENTS.md).

## Running it

Needs Node ≥ 22.12 and pnpm (`corepack enable pnpm`).

```sh
pnpm install
pnpm dev                 # or: pnpm dev -- ~/code/some-project
```

Linux (Arch + Hyprland) is the primary platform; macOS and Windows come later.

## Contributing

Read [AGENTS.md](AGENTS.md) first. It covers the principles, the architecture and the rules for gaze and gesture work, and it applies to humans as much as to coding agents.

## License

[GPL-3.0-or-later](LICENSE)
