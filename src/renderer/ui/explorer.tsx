import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { WorkspaceInfo } from "../../shared/ipc";
import { registerDwellTargets } from "../gaze/dwell-targets";
import { gazeButtonSample } from "../gaze/gaze-buttons";
import type { Runtime } from "../runtime";
import { useConfigValue, useStore } from "../store";
import { sortEntries, visibleRows, type LoadedDirectories } from "./file-tree";
import { OpenFolderButton } from "./open-folder-button";

export interface ExplorerProps {
  runtime: Runtime;
  workspace: WorkspaceInfo;
  openPath: string | null;
}

const previousPage = "explorer:previous";
const nextPage = "explorer:next";

function entryTarget(path: string): string {
  return `explorer:entry:${path}`;
}

/** File tree for the open folder. Mount it with `key={workspace.root}` so each folder starts fresh. */
export function Explorer({ runtime, workspace, openPath }: ExplorerProps) {
  const ignored = useConfigValue(runtime.config, "explorer.ignored");
  const doubleBlinkAction = useConfigValue(runtime.config, "gestures.double_blink.action");
  const { camera, calibration } = useStore(runtime.gaze.state);
  const gazeEnabled = camera === "on" && calibration.status === "calibrated";
  const navRef = useRef<HTMLElement>(null);
  const treeRef = useRef<HTMLUListElement>(null);
  const [loaded, setLoaded] = useState<LoadedDirectories>(() => new Map());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [page, setPage] = useState({ previous: false, next: false });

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

  const openTarget = useEffectEvent((targetId: unknown) => {
    if (runtime.state.get().workspace?.root !== workspace.root) return;
    if (targetId === previousPage || targetId === nextPage) {
      const tree = treeRef.current;
      const rowHeight = tree?.querySelector(".explorer__row")?.getBoundingClientRect().height;
      if (!tree || !rowHeight) return;
      const rowsPerPage = Math.max(1, Math.floor(tree.clientHeight / rowHeight));
      tree.scrollBy({
        top: (targetId === nextPage ? 1 : -1) * rowsPerPage * rowHeight,
        behavior: "instant",
      });
      return;
    }

    const row = rows.find(({ entry }) => entryTarget(entry.path) === targetId);
    if (!row) return;
    const { entry } = row;
    if (entry.kind === "file") return runtime.actions.run("file.open", { path: entry.path });
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(entry.path)) next.delete(entry.path);
      else next.add(entry.path);
      return next;
    });
    if (!row.expanded && !loaded.has(entry.path)) load(entry.path);
  });

  useLayoutEffect(() => {
    const nav = navRef.current;
    const tree = treeRef.current;
    if (!nav || !tree) return;
    const gaze = registerDwellTargets(runtime, {
      targetAt(x, y) {
        const button = document
          .elementFromPoint(x, y)
          ?.closest<HTMLButtonElement>("button[data-gaze-target]");
        return button && nav.contains(button) && !button.disabled
          ? (button.dataset.gazeTarget ?? null)
          : null;
      },
      highlight: setHighlighted,
      available: () =>
        document.hasFocus() &&
        runtime.voice.state.get().phase === "idle" &&
        !runtime.lineJump.get() &&
        !runtime.folderPicker.get(),
      sampleFor: () => runtime.config.get("gaze.learning.enabled"),
      confirm(targetId, point) {
        const action = runtime.config.get("gestures.double_blink.action");
        if (!action) return;
        if (point && action === "explorer.open") {
          const button = nav.querySelector<HTMLButtonElement>(
            `button[data-gaze-target="${CSS.escape(targetId)}"]:enabled`,
          );
          const axis = targetId.startsWith("explorer:entry:") ? "vertical" : "both";
          const sample = button && gazeButtonSample(button, point, axis);
          if (sample) runtime.run("gaze.learn", sample);
        }
        runtime.run(action, { targetId });
      },
    });
    const clearDwell = runtime.voice.state.subscribe(gaze.reset);
    const clearJumpDwell = runtime.lineJump.subscribe(gaze.reset);
    const clearFolderDwell = runtime.folderPicker.subscribe(gaze.reset);

    const unregister = runtime.actions.register("explorer.open", ({ args: { targetId } }) => {
      gaze.reset();
      return openTarget(targetId);
    });

    const refreshPage = (): void => {
      gaze.reset();
      const previous = tree.scrollTop > 0;
      const next = Math.ceil(tree.scrollTop) + tree.clientHeight < tree.scrollHeight;
      setPage((current) =>
        current.previous === previous && current.next === next ? current : { previous, next },
      );
    };

    const resizeObserver = new ResizeObserver(refreshPage);
    resizeObserver.observe(tree);
    const rowsObserver = new MutationObserver(refreshPage);
    rowsObserver.observe(tree, { childList: true });
    tree.addEventListener("scroll", refreshPage);
    window.addEventListener("blur", gaze.reset);
    return () => {
      resizeObserver.disconnect();
      rowsObserver.disconnect();
      tree.removeEventListener("scroll", refreshPage);
      window.removeEventListener("blur", gaze.reset);
      unregister();
      clearDwell();
      clearJumpDwell();
      clearFolderDwell();
      gaze.dispose();
    };
  }, [runtime]);

  const activate = (targetId: string): void => runtime.run("explorer.open", { targetId });

  return (
    <nav className="explorer" aria-label="Files" data-gaze-targets={gazeEnabled} ref={navRef}>
      <header className="explorer__header">
        <span className="explorer__title" title={workspace.root}>
          {workspace.name}
        </span>
        <OpenFolderButton runtime={runtime} />
      </header>
      {gazeEnabled && doubleBlinkAction === "explorer.open" ? (
        <p className="explorer__gaze-hint">Look to highlight, then double blink.</p>
      ) : null}
      <ul
        className="explorer__tree"
        role="tree"
        aria-label={workspace.name}
        data-voice-scroll="files"
        ref={treeRef}
      >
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
              data-voice-path={row.entry.path}
              data-voice-aliases={
                row.entry.kind === "directory"
                  ? `${row.expanded ? "Collapse" : "Expand"} ${row.entry.name}`
                  : `Open ${row.entry.name}`
              }
              data-gaze-target={entryTarget(row.entry.path)}
              data-dwelled={highlighted === entryTarget(row.entry.path)}
              style={{ "--depth": row.depth } as CSSProperties}
              onClick={() => activate(entryTarget(row.entry.path))}
            >
              <span className="explorer__chevron" aria-hidden="true">
                {row.entry.kind === "directory" ? (row.expanded ? "▾" : "▸") : ""}
              </span>
              <span className="explorer__name">{row.entry.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {gazeEnabled ? (
        <div className="explorer__pages">
          <button
            className="button"
            type="button"
            disabled={!page.previous}
            data-gaze-target={previousPage}
            data-dwelled={highlighted === previousPage}
            onClick={() => activate(previousPage)}
          >
            Previous page
          </button>
          <button
            className="button"
            type="button"
            disabled={!page.next}
            data-gaze-target={nextPage}
            data-dwelled={highlighted === nextPage}
            onClick={() => activate(nextPage)}
          >
            Next page
          </button>
        </div>
      ) : null}
    </nav>
  );
}
