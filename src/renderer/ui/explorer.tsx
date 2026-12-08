import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import type { DirectoryEntry, WorkspaceInfo } from "../../shared/ipc";
import type { Runtime } from "../runtime";
import { useConfigValue } from "../store";
import { sortEntries, visibleRows, type LoadedDirectories, type TreeRow } from "./file-tree";

export interface ExplorerProps {
  runtime: Runtime;
  workspace: WorkspaceInfo;
  openPath: string | null;
}

/** File tree for the open folder. Mount it with `key={workspace.root}` so each folder starts fresh. */
export function Explorer({ runtime, workspace, openPath }: ExplorerProps) {
  const ignored = useConfigValue(runtime.config, "explorer.ignored");
  const [loaded, setLoaded] = useState<LoadedDirectories>(() => new Map());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  const load = useCallback(
    (directory: string, isCurrent: () => boolean = () => true) => {
      runtime.bridge.workspace
        .readDirectory(directory)
        .then((entries) => {
          if (isCurrent())
            setLoaded((current) => new Map(current).set(directory, sortEntries(entries)));
        })
        .catch(runtime.report);
    },
    [runtime],
  );

  useEffect(() => {
    let mounted = true;
    load("", () => mounted);
    return () => {
      mounted = false;
    };
  }, [load]);

  const rows = useMemo(() => visibleRows(loaded, expanded, ignored), [loaded, expanded, ignored]);

  const toggle = (directory: DirectoryEntry): void => {
    const willExpand = !expanded.has(directory.path);
    setExpanded((current) => {
      const next = new Set(current);
      if (willExpand) next.add(directory.path);
      else next.delete(directory.path);
      return next;
    });
    if (willExpand && !loaded.has(directory.path)) load(directory.path);
  };

  const activate = (row: TreeRow): void => {
    if (row.entry.kind === "directory") toggle(row.entry);
    else runtime.run("file.open", { path: row.entry.path });
  };

  return (
    <nav className="explorer" aria-label="Files">
      <header className="explorer__header">
        <span className="explorer__title" title={workspace.root}>
          {workspace.name}
        </span>
        <button className="button" type="button" onClick={() => runtime.run("folder.open")}>
          Open…
        </button>
      </header>
      <ul className="explorer__tree" role="tree" aria-label={workspace.name}>
        {rows.map((row) => (
          <li
            key={row.entry.path}
            role="treeitem"
            aria-level={row.depth + 1}
            aria-expanded={row.entry.kind === "directory" ? row.expanded : undefined}
            aria-selected={row.entry.path === openPath}
          >
            <button
              className="explorer__row"
              type="button"
              style={{ "--depth": row.depth } as CSSProperties}
              onClick={() => activate(row)}
            >
              <span className="explorer__chevron" aria-hidden="true">
                {row.entry.kind === "directory" ? (row.expanded ? "▾" : "▸") : ""}
              </span>
              <span className="explorer__name">{row.entry.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
