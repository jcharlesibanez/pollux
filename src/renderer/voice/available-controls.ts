import type { ControlLabel } from "../../input/voice/control-match";
import type { Runtime } from "../runtime";

export interface VoiceControl extends ControlLabel {
  id: HTMLElement | string;
  detail?: string;
  run(): void | Promise<void>;
}

export interface VoiceScreen {
  controls: VoiceControl[];
  scope: "workspace" | "picker" | "modal";
}

const clickable =
  'button, a[href], [role="button"], [role^="menuitem"], input[type="checkbox"], textarea';

export function activeDialog(): HTMLDialogElement | undefined {
  return (
    document.activeElement?.closest<HTMLDialogElement>("dialog:modal") ??
    Array.from(document.querySelectorAll<HTMLDialogElement>("dialog:modal")).at(-1)
  );
}

function available(element: HTMLElement): boolean {
  return (
    element.isConnected &&
    !element.matches(":disabled, [aria-disabled='true']") &&
    !element.closest("[hidden], [inert], [aria-hidden='true'], [aria-disabled='true']") &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility === "visible"
  );
}

function labelOf(element: HTMLElement): string {
  const references = element.getAttribute("aria-labelledby")?.split(/\s+/u);
  const referenced = references
    ?.map((id) => document.getElementById(id)?.textContent)
    .join(" ")
    .trim();
  const named = element.dataset.voiceLabel || element.getAttribute("aria-label") || referenced;
  if (named) return named.trim();
  const copy = element.cloneNode(true) as HTMLElement;
  copy
    .querySelectorAll("small, code, .keybinding, [aria-hidden='true']")
    .forEach((hint) => hint.remove());
  return (copy.textContent?.trim() || element.title).replace(/\s+/gu, " ");
}

function activeMenu(root: HTMLElement): HTMLElement | undefined {
  const menus = (scope: ParentNode) =>
    Array.from(scope.querySelectorAll<HTMLElement>(".monaco-menu-container"));
  // Monaco can render its menus in an open shadow root to keep editor styling isolated.
  const containers = Array.from(root.querySelectorAll<HTMLElement>(".shadow-root-host"));
  return [
    ...menus(root),
    ...containers.flatMap((host) => (host.shadowRoot ? menus(host.shadowRoot) : [])),
  ]
    .filter(available)
    .at(-1);
}

export function availableVoiceControls(runtime: Runtime, phrase = ""): VoiceScreen {
  const dialog = activeDialog();
  const surface = dialog ?? document.body;
  const menu = activeMenu(surface);
  const root = menu ?? surface;
  const controls: VoiceControl[] = [];
  for (const element of root.querySelectorAll<HTMLElement>(clickable)) {
    if (!available(element) || (!menu && element.closest("dialog:modal") !== (dialog ?? null)))
      continue;
    const label = labelOf(element);
    if (!label) continue;
    const aliases = element.dataset.voiceAliases?.split("|") ?? [];
    const fullPath = element.dataset.voicePath;
    if (fullPath && fullPath !== label) aliases.push(fullPath, `open ${fullPath}`);
    controls.push({
      id: element,
      label,
      ...(fullPath ? { detail: fullPath } : {}),
      aliases,
      exact: element.hasAttribute("data-voice-exact"),
      run() {
        if (
          !available(element) ||
          activeDialog() !== dialog ||
          activeMenu(surface) !== menu ||
          labelOf(element) !== label
        ) {
          throw new Error("That control changed. Say its name again.");
        }
        if (element.hasAttribute("data-voice-folder-picker")) {
          const action = runtime.config.get("voice.commands.folder_action");
          if (!action) throw new Error("Voice folder navigation is disabled.");
          return runtime.actions.run(action, { source: "voice" });
        }
        return runtime.activateControl(() => {
          if (element.matches("textarea")) element.focus();
          if (menu)
            element.dispatchEvent(
              new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }),
            );
          else element.click();
        });
      },
    });
  }

  if (menu) {
    controls.push({
      id: menu,
      label: "Close editor menu",
      aliases: ["Cancel menu"],
      run() {
        if (activeMenu(surface) === menu)
          menu.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Escape",
              code: "Escape",
              keyCode: 27,
              bubbles: true,
            }),
          );
      },
    });
  } else if (!dialog && runtime.actions.has("editor.menu.open")) {
    controls.push({
      id: "editor.menu.open",
      label: "Open editor menu",
      aliases: ["Right click the editor", "Show context menu"],
      run: () => runtime.actions.run("editor.menu.open"),
    });
    const line = Number(/\bline\s+(\d+)\b/iu.exec(phrase)?.[1]);
    if (Number.isSafeInteger(line) && line > 0) {
      controls.push({
        id: `editor.line:${line}`,
        label: `Line ${line}`,
        aliases: [`Go to line ${line}`, `Select line ${line}`],
        run: () => runtime.actions.run("editor.line.focus", { line }),
      });
    }
  }

  for (const panel of root.querySelectorAll<HTMLElement>("[data-voice-scroll]")) {
    if (!available(panel) || panel.closest("dialog:modal") !== (dialog ?? null)) continue;
    const region = panel.dataset.voiceScroll;
    for (const direction of ["up", "down"] as const) {
      const sign = direction === "down" ? 1 : -1;
      const editor = region === "editor" && runtime.actions.has(`scroll.${direction}`);
      const canScroll =
        direction === "down"
          ? panel.scrollTop + panel.clientHeight < panel.scrollHeight - 1
          : panel.scrollTop > 0;
      if (!editor && !canScroll) continue;
      controls.push({
        id: `scroll:${region}:${direction}`,
        label: `Scroll ${region} ${direction}`,
        aliases: [`Scroll ${direction}`, `Scroll ${direction} in ${region}`],
        run() {
          if (!available(panel) || activeDialog() !== dialog)
            throw new Error("The scroll area changed.");
          if (editor)
            return runtime.actions.run(`scroll.${direction}`, { pixels: panel.clientHeight });
          panel.scrollBy({ top: panel.clientHeight * sign, behavior: "instant" });
        },
      });
    }
  }

  return {
    controls,
    scope: menu
      ? "modal"
      : dialog
        ? dialog.classList.contains("folder-picker")
          ? "picker"
          : "modal"
        : "workspace",
  };
}
