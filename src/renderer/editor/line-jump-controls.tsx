import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { FeedbackControls } from "../feedback/feedback-controls";
import { registerDwellTargets } from "../gaze/dwell-targets";
import { GazeDot } from "../gaze/gaze-dot";
import type { Runtime } from "../runtime";
import { useConfigValue, useStore } from "../store";
import type { LineJumpView } from "./line-jump";

export function LineJumpControls({
  runtime,
  triggerRef,
}: {
  runtime: Runtime;
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const view = useStore(runtime.lineJump);
  const { phase } = useStore(runtime.voice.state);
  const { camera, calibration } = useStore(runtime.gaze.state);
  const calibrated = camera === "on" && calibration.status === "calibrated";
  const confirm = useConfigValue(runtime.config, "editor.jump.double_blink.action");
  const controlsRef = useRef<HTMLDivElement>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);

  useLayoutEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const targets = registerDwellTargets(runtime, {
      targetAt(x, y) {
        const button = document
          .elementFromPoint(x, y)
          ?.closest<HTMLButtonElement>("button[data-jump-target]");
        return button && controls.contains(button) && !button.disabled
          ? (button.dataset.jumpTarget ?? null)
          : null;
      },
      highlight: setHighlighted,
      available: () =>
        document.hasFocus() &&
        runtime.voice.state.get().phase === "idle" &&
        !runtime.folderPicker.get(),
      confirm(targetId) {
        const action = runtime.config.get("editor.jump.double_blink.action");
        if (action) runtime.run(action, { targetId });
      },
    });
    const clearView = runtime.lineJump.subscribe(targets.reset);
    const clearVoice = runtime.voice.state.subscribe(targets.reset);
    const clearFolder = runtime.folderPicker.subscribe(targets.reset);
    window.addEventListener("blur", targets.reset);
    return () => {
      window.removeEventListener("blur", targets.reset);
      clearVoice();
      clearFolder();
      clearView();
      targets.dispose();
    };
  }, [runtime]);

  const activate = (targetId: string) => runtime.run("editor.jump.activate", { targetId });
  return (
    <div className="line-jump-controls" ref={controlsRef}>
      <button
        className="button gaze-button"
        type="button"
        ref={triggerRef}
        disabled={phase !== "idle"}
        data-jump-target="jump:open"
        data-dwelled={highlighted === "jump:open"}
        onClick={() => activate("jump:open")}
      >
        Jump to line
        {calibrated && confirm ? <small>Look here, then double blink</small> : null}
      </button>
      {view ? (
        <LineJumpDialog
          runtime={runtime}
          view={view}
          highlighted={highlighted}
          activate={activate}
          gazeConfirm={calibrated && Boolean(confirm)}
        />
      ) : null}
    </div>
  );
}

function LineJumpDialog({
  runtime,
  view,
  highlighted,
  activate,
  gazeConfirm,
}: {
  runtime: Runtime;
  view: LineJumpView;
  highlighted: string | null;
  activate: (id: string) => void;
  gazeConfirm: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const { bounds, headerHeight, regions, columns, pageSize, selection } = view;
  const pageCount = selection && Math.ceil(selection.region.lines.length / pageSize);
  const lines = selection?.region.lines.slice(
    selection.page * pageSize,
    (selection.page + 1) * pageSize,
  );
  const button = (id: string) => ({
    type: "button" as const,
    "data-jump-target": id,
    "data-dwelled": highlighted === id,
    onClick: () => activate(id),
  });
  return (
    <dialog
      className="line-jump"
      aria-labelledby="line-jump-title"
      ref={ref}
      style={{ top: bounds.top, left: bounds.left, width: bounds.width, height: bounds.height }}
      onCancel={(event) => {
        event.preventDefault();
        activate("jump:cancel");
      }}
    >
      <div
        className="line-jump__layout"
        style={{ gridTemplateRows: `${headerHeight}px minmax(0, 1fr)` }}
      >
        <header className="line-jump__header">
          <div className="line-jump__instructions" role="status">
            <strong id="line-jump-title">{selection ? "Choose a line" : "Choose a region"}</strong>
            {gazeConfirm ? <small>Look to highlight, then double blink</small> : null}
          </div>
          {selection && pageCount && pageCount > 1 ? (
            <button className="button gaze-button" {...button("jump:more")}>
              More lines
              <small>
                {selection.page + 1} of {pageCount}
              </small>
            </button>
          ) : null}
          <button
            className="button gaze-button"
            {...button(selection ? "jump:back" : "jump:cancel")}
          >
            {selection ? "Back to regions" : "Cancel"}
          </button>
          <FeedbackControls runtime={runtime} activeOnly />
        </header>
        {lines ? (
          <div
            className="line-jump__labels"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {lines.map(({ number, text }) => (
              <button
                key={number}
                className="button line-jump__label"
                {...button(`jump:line:${number}`)}
              >
                <strong>Line {number}</strong>
                <code>{text || "Blank line"}</code>
              </button>
            ))}
          </div>
        ) : (
          <div className="line-jump__regions">
            {regions.map(({ top, height, lines }, index) => {
              const first = lines[0]?.number;
              const last = lines.at(-1)?.number;
              return (
                <button
                  key={top}
                  className="button line-jump__region"
                  style={{ top, height }}
                  {...button(`jump:region:${index}`)}
                >
                  <strong>{first === last ? `Line ${first}` : `Lines ${first}–${last}`}</strong>
                </button>
              );
            })}
          </div>
        )}
      </div>
      {gazeConfirm ? <GazeDot bus={runtime.bus} /> : null}
    </dialog>
  );
}
