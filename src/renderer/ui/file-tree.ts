import type { DirectoryEntry } from "../../shared/ipc";

/** Directory listings loaded so far, keyed by workspace-relative path (`""` is the root). */
export type LoadedDirectories = ReadonlyMap<string, readonly DirectoryEntry[]>;

export interface TreeRow {
  entry: DirectoryEntry;
  depth: number;
  expanded: boolean;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Folders first, then natural order ("file2" before "file10"), ignoring case. */
export function sortEntries(entries: readonly DirectoryEntry[]): DirectoryEntry[] {
  return [...entries].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
    return collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  });
}

/** Flattens the loaded, expanded part of the tree into the rows to draw, in order. */
export function visibleRows(
  loaded: LoadedDirectories,
  expanded: ReadonlySet<string>,
  ignoredNames: readonly string[],
): TreeRow[] {
  const ignored = new Set(ignoredNames);
  const rows: TreeRow[] = [];
  const walk = (directory: string, depth: number): void => {
    for (const entry of loaded.get(directory) ?? []) {
      if (ignored.has(entry.name)) continue;
      const isExpanded = entry.kind === "directory" && expanded.has(entry.path);
      rows.push({ entry, depth, expanded: isExpanded });
      if (isExpanded) walk(entry.path, depth + 1);
    }
  };
  walk("", 0);
  return rows;
}
