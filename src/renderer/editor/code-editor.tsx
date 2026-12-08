import { useEffect, useRef } from "react";
import { monaco } from "./monaco";
import { defineEditorTheme, editorFontOptions, editorThemeName } from "./monaco-theme";

export interface CodeEditorProps {
  /** Absolute path of the workspace root. */
  root: string;
  /** Workspace-relative path of the file. */
  path: string;
  text: string;
}

export function CodeEditor({ root, path, text }: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const style = getComputedStyle(document.documentElement);
    defineEditorTheme(monaco, style);
    const editor = monaco.editor.create(container, {
      model: null,
      theme: editorThemeName,
      // Nothing can save yet, so typing would only create changes that silently vanish.
      readOnly: true,
      automaticLayout: true,
      ...editorFontOptions(style),
    });
    editorRef.current = editor;
    return () => {
      editor.dispose();
      editorRef.current = null;
    };
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    // The file's URI lets Monaco pick the language from its extension.
    const uri = monaco.Uri.joinPath(monaco.Uri.file(root), ...path.split("/"));
    const model = monaco.editor.createModel(text, undefined, uri);
    editor.setModel(model);
    // Disposing the model also detaches it from the editor, which may already be disposed.
    return () => model.dispose();
  }, [root, path, text]);

  return <div ref={containerRef} className="code-editor" />;
}
