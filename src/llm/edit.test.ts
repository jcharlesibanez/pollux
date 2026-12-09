import { describe, expect, it } from "vitest";
import { lineContext, prepareEdit } from "./edit";

const file = "src/example.ts";
const response = (
  ...edits: Array<{ file?: string; startLine: number; endLine: number; replacement: string }>
) => JSON.stringify({ edits: edits.map((edit) => ({ file, ...edit })) });

describe("cursor context and structured edits", () => {
  it("keeps the cursor, bounds the context, and includes nearby declared symbols", () => {
    const lines = [
      "const big = '" + "x".repeat(100) + "'",
      "function flag() {",
      "  return false",
      "}",
      "const unrelated = 42",
    ];
    expect(lineContext(file, "typescript", lines, 2, 3, 50)).toEqual({
      file,
      language: "typescript",
      startLine: 2,
      endLine: 3,
      lines: lines.slice(1, 3),
      symbols: ["flag"],
    });
    expect(lineContext(file, "typescript", lines, 1, 3, 50)).toBeNull();
  });

  it("produces a single undoable patch with the same line endings as the diff", () => {
    const before = "heading\r\nremove\r\nkeep\r\nreplace";
    const context = lineContext(file, "typescript", before.split("\r\n"), 3, 4, 100)!;
    const patch = prepareEdit(
      response(
        { startLine: 2, endLine: 2, replacement: "" },
        { startLine: 4, endLine: 4, replacement: "first\nsecond" },
      ),
      before,
      "\r\n",
      context,
      2000,
    );
    expect(patch.before).toBe(before);
    expect(patch.after).toBe("heading\r\nkeep\r\nfirst\r\nsecond");
    expect(
      before.slice(0, patch.startOffset) + patch.replacement + before.slice(patch.endOffset),
    ).toBe(patch.after);
  });

  it("preserves a visible difference for deletion of an empty line", () => {
    const before = "keep\n\nnext\n";
    const context = lineContext(file, "typescript", before.split("\n"), 2, 4, 100)!;
    const patch = prepareEdit(
      response({ startLine: 2, endLine: 2, replacement: "" }),
      before,
      "\n",
      context,
      2000,
    );
    expect(patch.before).toBe("keep\n\nnext");
    expect(patch.after).toBe("keep\nnext");
    expect(
      before.slice(0, patch.startOffset) + patch.replacement + before.slice(patch.endOffset),
    ).toBe("keep\nnext\n");
  });

  it("rejects every edit in a response containing an invalid range", () => {
    const before = "a\nb\nc\nd";
    const context = lineContext(file, "typescript", before.split("\n"), 2, 2, 100)!;
    const edit = { startLine: 2, endLine: 2, replacement: "new" };
    for (const invalid of [
      "not JSON",
      response(edit, { ...edit, file: "src/other.ts" }),
      response(edit, { ...edit, endLine: 5 }),
      response(edit, { ...edit, startLine: 3, endLine: 2 }),
      response(edit, { ...edit, startLine: 3, endLine: 3 }),
      response(edit, edit),
      response({ ...edit, replacement: "b" }),
    ]) {
      expect(() => prepareEdit(invalid, before, "\n", context, 2000)).toThrow();
    }
  });
});
