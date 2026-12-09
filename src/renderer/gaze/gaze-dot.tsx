import { useLayoutEffect, useRef } from "react";
import type { EventBus } from "../../core/event-bus";

export function GazeDot({ bus }: { bus: EventBus }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const dot = ref.current;
    if (!dot) return;
    return bus.on("gaze", ({ x, y, confidence }) => {
      dot.hidden = confidence <= 0;
      if (!dot.hidden) {
        dot.style.left = `${x}px`;
        dot.style.top = `${y}px`;
      }
    });
  }, [bus]);

  return <span aria-hidden="true" className="gaze-dot" hidden ref={ref} />;
}
