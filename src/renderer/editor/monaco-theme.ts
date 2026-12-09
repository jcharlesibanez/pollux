import type { monaco } from "./monaco";
import { cssColorToHex } from "./css-color";

type ThemeData = monaco.editor.IStandaloneThemeData;
type EditorOptions = monaco.editor.IStandaloneEditorConstructionOptions;

export const editorThemeName = "pollux";

// Monaco can't read CSS, so the theme's custom properties are copied into a Monaco theme.
const colorProperties: Record<string, string> = {
  "editor.background": "--pollux-editor-background",
  "editor.foreground": "--pollux-editor-foreground",
  "editorLineNumber.foreground": "--pollux-editor-line-number",
  "editorLineNumber.activeForeground": "--pollux-editor-line-number-active",
  "editor.lineHighlightBackground": "--pollux-editor-line-highlight",
  "editor.lineHighlightBorder": "--pollux-editor-line-highlight",
  "editor.selectionBackground": "--pollux-editor-selection",
  "editorCursor.foreground": "--pollux-editor-cursor",
  "editorIndentGuide.background1": "--pollux-editor-indent-guide",
  "editorWidget.background": "--pollux-editor-widget-background",
  "diffEditor.insertedLineBackground": "--pollux-diff-inserted-line",
  "diffEditor.insertedTextBackground": "--pollux-diff-inserted-text",
  "diffEditor.removedLineBackground": "--pollux-diff-removed-line",
  "diffEditor.removedTextBackground": "--pollux-diff-removed-text",
  "editorBracketHighlight.foreground1": "--pollux-editor-bracket-1",
  "editorBracketHighlight.foreground2": "--pollux-editor-bracket-2",
  "editorBracketHighlight.foreground3": "--pollux-editor-bracket-3",
  "scrollbarSlider.background": "--pollux-scrollbar",
  "scrollbarSlider.hoverBackground": "--pollux-scrollbar-hover",
  "scrollbarSlider.activeBackground": "--pollux-scrollbar-hover",
};

const tokenProperties: Record<string, string> = {
  comment: "--pollux-syntax-comment",
  keyword: "--pollux-syntax-keyword",
  string: "--pollux-syntax-string",
  number: "--pollux-syntax-number",
  type: "--pollux-syntax-type",
  regexp: "--pollux-syntax-regexp",
  delimiter: "--pollux-syntax-punctuation",
  tag: "--pollux-syntax-tag",
  "attribute.name": "--pollux-syntax-attribute",
};

const baseThemes = new Set<ThemeData["base"]>(["vs", "vs-dark", "hc-black", "hc-light"]);

function read(style: CSSStyleDeclaration, property: string): string {
  return style.getPropertyValue(property).trim();
}

/** Defines (or redefines, after a theme change) the Monaco theme from the CSS custom properties. */
export function defineEditorTheme(api: typeof monaco, style: CSSStyleDeclaration): void {
  const base = read(style, "--pollux-editor-base-theme") as ThemeData["base"];

  const colors: ThemeData["colors"] = {};
  for (const [key, property] of Object.entries(colorProperties)) {
    const hex = cssColorToHex(read(style, property));
    if (hex) colors[key] = hex;
  }

  const rules: ThemeData["rules"] = [];
  for (const [token, property] of Object.entries(tokenProperties)) {
    const hex = cssColorToHex(read(style, property));
    // Monaco token rules want hex without the leading '#'.
    if (hex) rules.push({ token, foreground: hex.slice(1) });
  }

  api.editor.defineTheme(editorThemeName, {
    base: baseThemes.has(base) ? base : "vs-dark",
    inherit: true,
    colors,
    rules,
  });
}

/** Font options for a new editor, from the same custom properties. */
export function editorFontOptions(style: CSSStyleDeclaration): EditorOptions {
  const options: EditorOptions = {};
  const fontFamily = read(style, "--pollux-editor-font-family");
  const fontSize = Number.parseFloat(read(style, "--pollux-editor-font-size"));
  // Monaco treats line heights below 8 as a multiple of the font size.
  const lineHeight = Number.parseFloat(read(style, "--pollux-editor-line-height"));
  if (fontFamily) options.fontFamily = fontFamily;
  if (Number.isFinite(fontSize)) options.fontSize = fontSize;
  if (Number.isFinite(lineHeight)) options.lineHeight = lineHeight;
  return options;
}
