import type { Dispose } from "../core/dispose";
import { monaco } from "./editor/monaco";
import { defineEditorTheme, editorFontOptions, editorThemeName } from "./editor/monaco-theme";
import type { Runtime } from "./runtime";

export function loadUserSettings(runtime: Runtime): Dispose {
  const settings = runtime.bridge.settings;
  let stopped = false;
  let stopLua: Dispose | undefined;
  const stylesheet = document.createElement("style");
  stylesheet.dataset.pollux = "user-theme";
  document.head.appendChild(stylesheet);
  let version = 0;

  async function updateTheme(): Promise<void> {
    const request = ++version;
    try {
      const css = (await settings.readTheme()) ?? "";
      if (stopped || request !== version || stylesheet.textContent === css) return;
      stylesheet.textContent = css;
      const style = getComputedStyle(document.documentElement);
      defineEditorTheme(monaco, style);
      monaco.editor.setTheme(editorThemeName);
      const fonts = editorFontOptions(style);
      // Monaco lists the original and modified panes of open diffs here as code editors too.
      for (const editor of monaco.editor.getEditors()) editor.updateOptions(fonts);
    } catch (error) {
      if (!stopped && request === version) runtime.report(error);
    }
  }

  const unwatch = settings.onThemeChanged(() => void updateTheme());
  void updateTheme();
  void settings
    .readLua()
    .then(async (sources) => {
      if (!sources || stopped) return;
      const [{ startUserLua }, { LuaFactory }, { default: wasmUrl }] = await Promise.all([
        import("../lua/host"),
        import("wasmoon"),
        import("wasmoon/dist/glue.wasm?url"),
      ]);
      if (stopped) return;
      // Wasmoon's browser fallback uses an external CDN. Always give it the bundled asset.
      const factory = new LuaFactory(new URL(wasmUrl, document.baseURI).href);
      const close = await startUserLua(runtime, sources, factory);
      if (stopped) close();
      else stopLua = close;
    })
    .catch((error: unknown) => {
      if (!stopped) runtime.report(error);
    });

  return () => {
    stopped = true;
    unwatch();
    stopLua?.();
    stylesheet.remove();
  };
}
