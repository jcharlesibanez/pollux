import * as monaco from "monaco-editor/editor";
import "monaco-editor/features/register.all";
import "monaco-editor/languages/definitions/register.all";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";

// Syntax highlighting comes from the language definitions above, so the core editor worker is
// the only one bundled. Language services (TypeScript, JSON, ...) stay out until Pollux has a
// project model: without one they flag every import in a real project as unresolved.
// The worker ships with the app, so nothing is fetched at runtime.
globalThis.MonacoEnvironment = { getWorker: () => new EditorWorker() };

export { monaco };
