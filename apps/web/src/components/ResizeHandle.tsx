import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { cx } from "~/lib/format";

/** Pointer + keyboard resize on a side panel's inner edge (RightPanelResizeHandle, t3code MIT). */
export function ResizeHandle({
  label,
  edge,
  width,
  min,
  max,
  defaultWidth,
  clamp,
  onLive,
  onCommit,
  className,
}: {
  readonly label: string;
  /** The panel's edge the handle sits on: "left" for a panel docked right, "right" for one docked left. */
  readonly edge: "left" | "right";
  readonly width: number;
  readonly min: number;
  readonly max: number;
  readonly defaultWidth: number;
  readonly clamp: (w: number) => number;
  /** The width while dragging, then null. */
  readonly onLive: (w: number | null) => void;
  readonly onCommit: (w: number) => void;
  readonly className?: string;
}) {
  const grow = edge === "left" ? -1 : 1;
  const drag = useRef<{ readonly x: number; readonly w: number; last: number } | null>(null);
  const onLiveRef = useRef(onLive);
  onLiveRef.current = onLive;
  useEffect(
    () => () => {
      if (drag.current) {
        drag.current = null;
        document.documentElement.style.cursor = "";
        onLiveRef.current(null);
      }
    },
    [],
  );
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w: width, last: width };
    document.documentElement.style.cursor = "col-resize";
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    d.last = clamp(d.w + grow * (e.clientX - d.x));
    onLive(d.last);
  };
  const end = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    document.documentElement.style.cursor = "";
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    onCommit(d.last);
    onLive(null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = grow * (e.shiftKey ? 64 : 24);
    if (e.key === "ArrowRight") onCommit(clamp(width + step));
    else if (e.key === "ArrowLeft") onCommit(clamp(width - step));
    else if (e.key === "Home") onCommit(clamp(defaultWidth));
    else return;
    e.preventDefault();
  };
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onCommit(clamp(defaultWidth))}
      onKeyDown={onKeyDown}
      title="Drag to resize · double-click to reset"
      className={cx(
        "group absolute inset-y-0 z-40 w-1 cursor-col-resize touch-none select-none outline-none any-pointer-coarse:w-2",
        edge === "left" ? "left-0 -translate-x-1/2" : "right-0 translate-x-1/2",
        className,
      )}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-transparent transition-colors duration-150 group-hover:bg-border group-focus-visible:bg-primary/60 group-active:bg-primary/60"
      />
    </div>
  );
}
