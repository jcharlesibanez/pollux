import { describe, expect, it } from "vitest";
import type { DirectoryEntry } from "../../shared/ipc";
import { sortEntries, visibleRows } from "./file-tree";

const file = (path: string): DirectoryEntry => ({
  name: path.split("/").at(-1) ?? path,
  path,
  kind: "file",
});
const dir = (path: string): DirectoryEntry => ({ ...file(path), kind: "directory" });

describe("sortEntries", () => {
  it("puts folders first, then natural, case-insensitive order", () => {
    const sorted = sortEntries([
      file("file10.ts"),
      dir("src"),
      file("README.md"),
      file("file2.ts"),
      dir(".github"),
      file("app.ts"),
    ]);

    expect(sorted.map((entry) => entry.name)).toEqual([
      ".github",
      "src",
      "app.ts",
      "file2.ts",
      "file10.ts",
      "README.md",
    ]);
  });

  it("does not mutate its input", () => {
    const entries = [file("b"), file("a")];

    sortEntries(entries);

    expect(entries.map((entry) => entry.name)).toEqual(["b", "a"]);
  });
});

describe("visibleRows", () => {
  const loaded = new Map([
    ["", [dir("src"), dir("node_modules"), file("package.json")]],
    ["src", [dir("src/ui"), file("src/main.ts")]],
    ["src/ui", [file("src/ui/button.tsx")]],
  ]);

  it("shows only the top level when nothing is expanded", () => {
    const rows = visibleRows(loaded, new Set(), []);

    expect(rows.map((row) => row.entry.path)).toEqual(["src", "node_modules", "package.json"]);
    expect(rows.every((row) => row.depth === 0 && !row.expanded)).toBe(true);
  });

  it("nests expanded folders with increasing depth", () => {
    const rows = visibleRows(loaded, new Set(["src", "src/ui"]), []);

    expect(rows.map((row) => [row.entry.path, row.depth, row.expanded])).toEqual([
      ["src", 0, true],
      ["src/ui", 1, true],
      ["src/ui/button.tsx", 2, false],
      ["src/main.ts", 1, false],
      ["node_modules", 0, false],
      ["package.json", 0, false],
    ]);
  });

  it("hides ignored names at every depth", () => {
    const rows = visibleRows(loaded, new Set(["src"]), ["node_modules", "main.ts"]);

    expect(rows.map((row) => row.entry.path)).toEqual(["src", "src/ui", "package.json"]);
  });

  it("shows an expanded folder with no listing yet as empty", () => {
    const rows = visibleRows(loaded, new Set(["node_modules"]), []);

    expect(rows.find((row) => row.entry.path === "node_modules")?.expanded).toBe(true);
    expect(rows).toHaveLength(3);
  });
});
