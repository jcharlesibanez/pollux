import { useLayoutEffect, useRef, useState } from "react";
import { FeedbackControls } from "../feedback/feedback-controls";
import { GazeDot } from "../gaze/gaze-dot";
import type { Runtime } from "../runtime";
import { useStore } from "../store";
import { VoiceCommandControl } from "../voice/voice-command-control";
import type { FolderPickerState } from "../workspace-actions";
import { useFolderTargets } from "./use-folder-targets";

export function FolderPicker({ runtime, picker }: { runtime: Runtime; picker: FolderPickerState }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [pages, setPages] = useState({ previous: false, next: false });
  const { directory, pending, error } = picker;
  const voiceError = useStore(runtime.voice.commands).error;
  const activate = (targetId: string) => {
    runtime.run(
      targetId === "folder:previous" || targetId === "folder:next"
        ? "folder.picker.page"
        : "folder.picker.navigate",
      { targetId },
    );
  };
  const highlighted = useFolderTargets(runtime, dialog, {
    available: () => Boolean(runtime.folderPicker.get()),
    confirm: activate,
    scroll: () => list.current,
  });

  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  useLayoutEffect(() => {
    const tree = list.current;
    if (!tree) return;
    tree.scrollTop = 0;
    const refreshPages = () => {
      const previous = tree.scrollTop > 0;
      const next = Math.ceil(tree.scrollTop) + tree.clientHeight < tree.scrollHeight;
      setPages((current) =>
        current.previous === previous && current.next === next ? current : { previous, next },
      );
    };
    const observer = new ResizeObserver(refreshPages);
    observer.observe(tree);
    tree.addEventListener("scroll", refreshPages);
    return () => {
      observer.disconnect();
      tree.removeEventListener("scroll", refreshPages);
    };
  }, [directory]);

  useLayoutEffect(
    () =>
      runtime.actions.register("folder.picker.page", ({ args: { targetId } }) => {
        const tree = list.current;
        const rowHeight = tree?.querySelector("button")?.getBoundingClientRect().height;
        if (!tree || !rowHeight || runtime.folderPicker.get()?.pending) return;
        if (targetId !== "folder:previous" && targetId !== "folder:next") return;
        const rowsPerPage = Math.max(1, Math.floor(tree.clientHeight / rowHeight));
        tree.scrollBy({
          top: (targetId === "folder:next" ? 1 : -1) * rowsPerPage * rowHeight,
          behavior: "instant",
        });
      }),
    [runtime],
  );

  const button = (id: string) => ({
    type: "button" as const,
    "data-folder-target": id,
    "data-dwelled": highlighted === id,
    onClick: () => activate(id),
  });

  return (
    <dialog
      className="folder-picker"
      ref={dialog}
      aria-labelledby="folder-picker-title"
      onCancel={(event) => {
        event.preventDefault();
        activate("folder:cancel");
      }}
    >
      <div className="folder-picker__layout">
        <header className="folder-picker__header">
          <strong id="folder-picker-title">Open folder</strong>
          {directory ? <span title={directory.path}>{directory.path}</span> : null}
          {pending ? (
            <small role="status">
              {pending === "open" ? "Opening folder…" : "Loading folders…"}
            </small>
          ) : null}
          {error || voiceError ? <small role="alert">{error || voiceError}</small> : null}
        </header>
        <div className="folder-picker__controls">
          <button
            className="button gaze-button"
            disabled={Boolean(pending) || !directory?.canGoUp}
            {...button("folder:parent")}
          >
            Parent folder
          </button>
          <button
            className="button gaze-button"
            disabled={Boolean(pending) || !directory}
            data-gaze-assist=""
            {...button("folder:open")}
          >
            Open this folder
          </button>
          <button
            className="button gaze-button"
            disabled={pending === "open" || pending === "cancel"}
            {...button("folder:cancel")}
          >
            Cancel
          </button>
        </div>
        <ul
          className="folder-picker__list"
          ref={list}
          aria-label="Subfolders"
          data-voice-scroll="folders"
        >
          {directory?.folders.map((name, index) => (
            <li key={name}>
              <button
                className="button gaze-button"
                title={name}
                data-voice-aliases={`Enter ${name}|Open ${name} folder`}
                disabled={Boolean(pending)}
                {...button(`folder:child:${index}`)}
              >
                <span>{name}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="folder-picker__controls">
          <button
            className="button gaze-button"
            disabled={Boolean(pending) || !pages.previous}
            {...button("folder:previous")}
          >
            Previous page
          </button>
          <button
            className="button gaze-button"
            disabled={Boolean(pending) || !pages.next}
            {...button("folder:next")}
          >
            Next page
          </button>
          <VoiceCommandControl runtime={runtime} inFolderPicker />
          <FeedbackControls runtime={runtime} activeOnly />
        </div>
      </div>
      <GazeDot bus={runtime.bus} />
    </dialog>
  );
}
