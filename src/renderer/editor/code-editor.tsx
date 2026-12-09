import { useEffect, useRef } from "react";
import type { Runtime } from "../runtime";
import { rankControls } from "../../input/voice/control-match";
import { availableVoiceControls } from "../voice/available-controls";
import { useStore } from "../store";
import { registerVoiceActions } from "../voice/voice-actions";
import { VoiceControls } from "../voice/voice-controls";
import { registerEditorScroll } from "./gaze-scroll";
import { registerLineJump } from "./line-jump";
import { LineJumpControls } from "./line-jump-controls";
import { monaco } from "./monaco";
import { defineEditorTheme, editorFontOptions, editorThemeName } from "./monaco-theme";

export interface CodeEditorProps {
  runtime: Runtime;
  /** Absolute path of the workspace root. */
  root: string;
  /** Workspace-relative path of the file. */
  path: string;
  text: string;
}

export function CodeEditor({ runtime, root, path, text }: CodeEditorProps) {
  const workspaceRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const jumpTriggerRef = useRef<HTMLButtonElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const drafts = useRef(new Map<string, monaco.editor.ITextModel>());
  const topZoneRef = useRef<HTMLSpanElement>(null);
  const bottomZoneRef = useRef<HTMLSpanElement>(null);
  const { clutchActive } = useStore(runtime.gaze.state);
  const lineJump = useStore(runtime.lineJump);

  useEffect(() => {
    const container = containerRef.current;
    const workspace = workspaceRef.current;
    const pane = paneRef.current;
    const jumpTrigger = jumpTriggerRef.current;
    const topZone = topZoneRef.current;
    const bottomZone = bottomZoneRef.current;
    if (!container || !workspace || !pane || !jumpTrigger || !topZone || !bottomZone) return;
    const retained = drafts.current;
    const style = getComputedStyle(document.documentElement);
    defineEditorTheme(monaco, style);
    const editor = monaco.editor.create(container, {
      model: null,
      theme: editorThemeName,
      // Structured edits use the model's undo stack. Typing directly remains disabled.
      readOnly: true,
      automaticLayout: true,
      ...editorFontOptions(style),
    });
    editorRef.current = editor;
    const disposeMenu = runtime.actions.register("editor.menu.open", () => {
      if (!editor.getModel()) return;
      editor.focus();
      return editor.getAction("editor.action.showContextMenu")?.run();
    });
    const disposeFocusLine = runtime.actions.register("editor.line.focus", ({ args: { line } }) => {
      const model = editor.getModel();
      if (
        !model ||
        typeof line !== "number" ||
        !Number.isSafeInteger(line) ||
        line < 1 ||
        line > model.getLineCount()
      ) {
        throw new Error("That line is outside the open file.");
      }
      editor.setPosition({ lineNumber: line, column: 1 });
      editor.revealLineInCenterIfOutsideViewport(line);
    });
    const disposeJump = registerLineJump(runtime, editor, workspace, pane, jumpTrigger);
    const disposeScroll = registerEditorScroll(runtime, editor, (x, y) => {
      // A point over the floating controls or another window must leave the scroll zone.
      if (
        runtime.lineJump.get() ||
        !document.hasFocus() ||
        !container.contains(document.elementFromPoint(x, y))
      )
        return null;
      const top = topZone.getBoundingClientRect();
      if (y >= top.top && y < top.bottom) {
        return { direction: "up", depth: (top.bottom - y) / top.height };
      }
      const bottom = bottomZone.getBoundingClientRect();
      if (y > bottom.top && y <= bottom.bottom) {
        return { direction: "down", depth: (y - bottom.top) / bottom.height };
      }
      return null;
    });
    const disposeVoice = registerVoiceActions(runtime, {
      hasFocus: () => document.hasFocus(),
      recordingControl(text) {
        const { controls } = availableVoiceControls(runtime);
        const finish = controls.find(
          ({ id }) => typeof id !== "string" && id.hasAttribute("data-voice-finish-recording"),
        );
        if (!finish || !rankControls(text, [finish], 1, 0).length) return;
        return () => void Promise.resolve(finish.run()).catch(runtime.report);
      },
      lineAt(x, y) {
        if (!container.contains(document.elementFromPoint(x, y))) return null;
        const target = editor.getTargetAtClientPoint(x, y);
        if (
          target?.type === monaco.editor.MouseTargetType.CONTENT_TEXT ||
          (target?.type === monaco.editor.MouseTargetType.CONTENT_EMPTY &&
            !target.detail.isAfterLines)
        ) {
          return target.position.lineNumber;
        }
        return null;
      },
      snapshot() {
        const model = editor.getModel();
        const { workspace, file } = runtime.state.get();
        if (
          !model ||
          !workspace ||
          !file ||
          model.uri.toString() !== fileUri(workspace.root, file.path).toString()
        )
          return null;
        const version = model.getVersionId();
        return {
          file: file.path,
          language: model.getLanguageId(),
          lines: model.getLinesContent(),
          cursor: editor.getPosition()?.lineNumber ?? 1,
          before: model.getValue(),
          eol: model.getEOL(),
          isCurrent() {
            const current = runtime.state.get();
            return (
              editor.getModel() === model &&
              model.getVersionId() === version &&
              current.workspace?.root === workspace.root &&
              current.file?.path === file.path
            );
          },
          apply(edit) {
            const start = model.getPositionAt(edit.startOffset);
            const end = model.getPositionAt(edit.endOffset);
            const range = monaco.Range.fromPositions(start, end);
            model.pushStackElement();
            model.pushEditOperations(null, [{ range, text: edit.replacement }], () => null);
            model.pushStackElement();
            retained.set(model.uri.toString(), model);
          },
          undo: () => model.undo(),
        };
      },
    });
    const regionDecoration = editor.createDecorationsCollection();
    const disposeRegion = runtime.voice.state.subscribe(() => {
      const voiceState = runtime.voice.state.get();
      const region = "region" in voiceState ? voiceState.region : null;
      const model = editor.getModel();
      const { workspace, file } = runtime.state.get();
      if (
        !region?.fromGaze ||
        !workspace ||
        file?.path !== region.file ||
        !model ||
        model.uri.toString() !== fileUri(workspace.root, file.path).toString()
      ) {
        regionDecoration.clear();
        return;
      }
      regionDecoration.set([
        {
          range: new monaco.Range(
            region.startLine,
            1,
            region.endLine,
            model.getLineMaxColumn(region.endLine),
          ),
          options: {
            isWholeLine: true,
            className: "editor-gaze-context",
          },
        },
      ]);
    });
    const modelChange = editor.onDidChangeModel(() => runtime.run("voice.cancel"));
    return () => {
      modelChange.dispose();
      disposeRegion();
      disposeVoice();
      disposeScroll();
      disposeJump();
      disposeMenu();
      disposeFocusLine();
      editor.dispose();
      for (const model of retained.values()) model.dispose();
      retained.clear();
      editorRef.current = null;
    };
  }, [runtime]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    // The file's URI lets Monaco pick the language from its extension.
    const uri = fileUri(root, path);
    const key = uri.toString();
    const retained = drafts.current;
    const model = retained.get(key) ?? monaco.editor.createModel(text, undefined, uri);
    editor.setModel(model);
    return () => {
      if (!retained.has(key) && !model.isDisposed()) model.dispose();
    };
  }, [runtime, root, path, text]);

  return (
    <div className="editor-workspace" ref={workspaceRef}>
      <div className="editor-toolbar">
        <VoiceControls runtime={runtime} />
        <LineJumpControls runtime={runtime} triggerRef={jumpTriggerRef} />
      </div>
      <div
        className="editor-pane"
        data-gaze-scroll={clutchActive && !lineJump}
        data-voice-scroll="editor"
        ref={paneRef}
      >
        <div ref={containerRef} className="code-editor" />
        <span
          aria-hidden="true"
          className="editor-scroll-zone editor-scroll-zone--top"
          ref={topZoneRef}
        />
        <span
          aria-hidden="true"
          className="editor-scroll-zone editor-scroll-zone--bottom"
          ref={bottomZoneRef}
        />
      </div>
    </div>
  );
}

function fileUri(root: string, path: string): monaco.Uri {
  return monaco.Uri.joinPath(monaco.Uri.file(root), ...path.split("/"));
}
