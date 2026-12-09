import type { editor } from "monaco-editor/editor";
import type { Dispose } from "../../core/dispose";
import type { Runtime } from "../runtime";

interface JumpLine {
  number: number;
  text: string;
}

export interface JumpRegion {
  top: number;
  height: number;
  lines: JumpLine[];
}

export interface LineJumpView {
  bounds: DOMRectReadOnly;
  headerHeight: number;
  regions: JumpRegion[];
  columns: number;
  pageSize: number;
  selection: { region: JumpRegion; page: number } | null;
}

export function jumpRegions(
  lines: Iterable<JumpLine & { y: number }>,
  height: number,
  targetSize: number,
): JumpRegion[] {
  const count = Math.floor(height / targetSize);
  if (!Number.isFinite(count) || count < 1) return [];
  const bandHeight = height / count;
  const regions = Array.from({ length: count }, (_, index): JumpRegion => ({
    top: index * bandHeight,
    height: bandHeight,
    lines: [],
  }));
  for (const { y, number, text } of lines) {
    const index = Math.min(count - 1, Math.max(0, Math.floor(y / bandHeight)));
    regions[index]?.lines.push({ number, text });
  }
  return regions.filter(({ lines }) => lines.length > 0);
}

function* visibleLines(code: editor.ICodeEditor, model: editor.ITextModel) {
  const scrollTop = code.getScrollTop();
  for (const range of code.getVisibleRanges()) {
    for (let number = range.startLineNumber; number <= range.endLineNumber; number++) {
      const top = code.getTopForLineNumber(number);
      const bottom = code.getBottomForLineNumber(number);
      yield {
        number,
        text: model.getLineContent(number).trim(),
        y: (top + bottom) / 2 - scrollTop,
      };
    }
  }
}

export function registerLineJump(
  { actions, gaze, voice, lineJump }: Pick<Runtime, "actions" | "gaze" | "voice" | "lineJump">,
  code: editor.ICodeEditor,
  workspace: HTMLElement,
  pane: HTMLElement,
  trigger: HTMLButtonElement,
): Dispose {
  const close = () => lineJump.update(() => null);

  const unregister = actions.register("editor.jump.activate", ({ args: { targetId } }) => {
    if (targetId === "jump:cancel") {
      close();
      return;
    }
    if (voice.state.get().phase !== "idle") return;
    const view = lineJump.get();
    if (!view) {
      const gazeState = gaze.state.get();
      if (
        targetId !== "jump:open" ||
        gazeState.practice ||
        gazeState.calibration.status === "calibrating"
      )
        return;
      const model = code.getModel();
      if (!model) return;
      const bounds = workspace.getBoundingClientRect();
      const body = pane.getBoundingClientRect();
      const targetSize = Number.parseFloat(getComputedStyle(trigger).minHeight);
      const columns = Math.floor(body.width / targetSize);
      const rows = Math.floor(body.height / targetSize);
      if (!Number.isFinite(targetSize) || targetSize <= 0 || columns < 2 || rows < 1) {
        throw new Error("Make the editor larger to show line jump targets.");
      }
      const regions = jumpRegions(visibleLines(code, model), body.height, targetSize);
      if (!regions.length) return;
      lineJump.update(() => ({
        bounds,
        headerHeight: body.top - bounds.top,
        regions,
        columns,
        pageSize: columns * rows,
        selection: null,
      }));
      return;
    }

    const { selection, pageSize } = view;
    if (!selection) {
      const region = view.regions.find((_, index) => targetId === `jump:region:${index}`);
      if (region) lineJump.update(() => ({ ...view, selection: { region, page: 0 } }));
      return;
    }
    if (targetId === "jump:back") {
      lineJump.update(() => ({ ...view, selection: null }));
      return;
    }
    const { region, page } = selection;
    if (targetId === "jump:more") {
      const pages = Math.ceil(region.lines.length / pageSize);
      if (pages > 1) {
        lineJump.update(() => ({ ...view, selection: { region, page: (page + 1) % pages } }));
      }
      return;
    }
    const line = region.lines
      .slice(page * pageSize, (page + 1) * pageSize)
      .find(({ number }) => targetId === `jump:line:${number}`);
    if (!line || !code.getModel()) return;
    close();
    const position = { lineNumber: line.number, column: 1 };
    code.setPosition(position);
    code.revealPositionInCenterIfOutsideViewport(position);
  });

  const disposeVoice = voice.state.subscribe(() => {
    if (voice.state.get().phase !== "idle") close();
  });
  const disposeGaze = gaze.state.subscribe(() => {
    const { camera, calibration, practice } = gaze.state.get();
    if (camera !== "on" || calibration.status !== "calibrated" || practice) close();
  });
  const editorChanges = [
    code.onDidChangeModel(close),
    code.onDidChangeModelContent(close),
    code.onDidChangeHiddenAreas(close),
    code.onDidScrollChange(close),
    code.onDidLayoutChange(close),
  ];
  window.addEventListener("blur", close);
  window.addEventListener("resize", close);
  return () => {
    window.removeEventListener("resize", close);
    window.removeEventListener("blur", close);
    for (const subscription of editorChanges) subscription.dispose();
    disposeGaze();
    disposeVoice();
    unregister();
    close();
  };
}
