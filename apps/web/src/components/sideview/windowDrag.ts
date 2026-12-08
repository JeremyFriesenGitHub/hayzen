import { useSyncExternalStore } from "react";
import type { WindowRect } from "~/state/store";

/**
 * Moving and resizing the Side View's floating windows, and snapping them like desktop windows:
 * over the Side View or against the right edge puts a window back in it, the left edge fills the
 * left half, the top edge fills everything. While dragging, an outline shows where it will land.
 *
 * Drags live here, outside React state, so a moving window re-renders only the window layer.
 */

export type SnapTarget = "dock" | "left" | "fill";
export type DragMode = "move" | "e" | "w" | "s" | "se" | "sw";

export const MIN_WINDOW_W = 320;
export const MIN_WINDOW_H = 220;
/** How close to an edge of the app the pointer must get to snap. */
const EDGE = 16;
/** How much of a window must stay on screen, so its title bar can always be grabbed. */
const KEEP_VISIBLE = 96;

interface Point {
  readonly x: number;
  readonly y: number;
}

const inside = (p: Point, r: WindowRect) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

/** Where a window dropped with the pointer at `p` goes. `side` is the open Side View, if any. */
export function snapTargetAt(p: Point, desk: WindowRect, side: WindowRect | null): SnapTarget | null {
  if (side && inside(p, side)) return "dock";
  if (p.x >= desk.x + desk.w - EDGE) return "dock";
  if (p.x <= desk.x + EDGE) return "left";
  if (p.y <= desk.y + EDGE) return "fill";
  return null;
}

/** The outline for a snap target: the Side View (or where it would open), the left half, or all of it. */
export function snapRect(target: SnapTarget, desk: WindowRect, side: WindowRect | null, sideWidth: number): WindowRect {
  if (target === "dock") return side ?? { x: desk.x + desk.w - Math.min(sideWidth, desk.w), y: desk.y, w: Math.min(sideWidth, desk.w), h: desk.h };
  if (target === "left") return { x: desk.x, y: desk.y, w: Math.round(desk.w / 2), h: desk.h };
  return desk;
}

/** Keeps a window big enough to use and its title bar reachable inside a `vw` x `vh` viewport. */
export function clampRect(r: WindowRect, vw: number, vh: number): WindowRect {
  const w = Math.max(MIN_WINDOW_W, Math.min(r.w, vw));
  const h = Math.max(MIN_WINDOW_H, Math.min(r.h, vh));
  return {
    w,
    h,
    x: Math.round(Math.min(vw - KEEP_VISIBLE, Math.max(KEEP_VISIBLE - w, r.x))),
    y: Math.round(Math.min(vh - 40, Math.max(0, r.y))),
  };
}

/** The rect a drag in `mode` produces after the pointer moved by (dx, dy) from `start`. */
export function dragRect(mode: DragMode, start: WindowRect, dx: number, dy: number): WindowRect {
  if (mode === "move") return { ...start, x: start.x + dx, y: start.y + dy };
  let { x, w, h } = start;
  if (mode === "e" || mode === "se") w = Math.max(MIN_WINDOW_W, start.w + dx);
  if (mode === "w" || mode === "sw") {
    w = Math.max(MIN_WINDOW_W, start.w - dx);
    x = start.x + start.w - w;
  }
  if (mode === "s" || mode === "se" || mode === "sw") h = Math.max(MIN_WINDOW_H, start.h + dy);
  return { x, y: start.y, w, h };
}

/** Rects of the app's work area and the open Side View, read from the page when needed. */
export function deskRects(): { readonly desk: WindowRect; readonly side: WindowRect | null } {
  const box = (el: Element | null): WindowRect | null => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
  };
  const desk = box(document.querySelector("[data-desk]")) ?? { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
  return { desk, side: box(document.querySelector("[data-side-view]")) };
}

export interface WindowDragActions {
  readonly dockTab: (id: string) => void;
  readonly setWindowRect: (id: string, rect: WindowRect, restore?: WindowRect) => void;
}

export interface WindowDrag {
  readonly id: string;
  readonly mode: DragMode;
  readonly rect: WindowRect;
  readonly snap: SnapTarget | null;
  readonly outline: WindowRect | null;
}

let current: WindowDrag | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The drag in progress, if any, for the window layer to draw. */
export function useWindowDrag(): WindowDrag | null {
  return useSyncExternalStore(subscribe, () => current);
}

/**
 * Starts moving or resizing window `id` from the pointer at `from`. A window snapped to half or all
 * of the app goes back to its `restore` size as soon as it moves, keeping the pointer on its title.
 */
export function beginWindowDrag(input: {
  readonly id: string;
  readonly mode: DragMode;
  readonly from: Point;
  readonly start: WindowRect;
  readonly restore?: WindowRect | undefined;
  readonly sideWidth: number;
  readonly actions: WindowDragActions;
}): void {
  if (current) return;
  const { id, mode, from, sideWidth, actions } = input;
  let start = input.start;
  let restored = !input.restore || mode !== "move";
  let frame = 0;
  let last = from;
  current = { id, mode, rect: start, snap: null, outline: null };
  emit();

  const update = () => {
    frame = 0;
    if (!current) return;
    if (!restored && Math.hypot(last.x - from.x, last.y - from.y) > 4 && input.restore) {
      restored = true;
      const along = (from.x - start.x) / Math.max(1, start.w);
      start = { ...input.restore, x: from.x - along * input.restore.w, y: from.y - Math.min(16, from.y - start.y) };
    }
    const rect = dragRect(mode, start, last.x - from.x, last.y - from.y);
    let snap: SnapTarget | null = null;
    let outline: WindowRect | null = null;
    if (mode === "move") {
      const { desk, side } = deskRects();
      snap = snapTargetAt(last, desk, side);
      outline = snap ? snapRect(snap, desk, side, sideWidth) : null;
    }
    current = { id, mode, rect, snap, outline };
    emit();
  };
  const onMove = (e: PointerEvent) => {
    last = { x: e.clientX, y: e.clientY };
    if (!frame) frame = requestAnimationFrame(update);
  };
  const finish = (commit: boolean) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey);
    if (frame) cancelAnimationFrame(frame);
    document.documentElement.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
    if (commit) update();
    const done = current;
    current = null;
    emit();
    if (!commit || !done) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (done.snap === "dock") actions.dockTab(id);
    else if (done.snap && done.outline) actions.setWindowRect(id, done.outline, input.restore ?? input.start);
    else actions.setWindowRect(id, clampRect(done.rect, vw, vh), restored ? undefined : input.restore);
  };
  const onUp = (e: PointerEvent) => {
    last = { x: e.clientX, y: e.clientY };
    finish(true);
  };
  const onCancel = () => finish(false);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") finish(false);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey);
  document.documentElement.style.cursor = mode === "move" ? "grabbing" : mode === "s" ? "ns-resize" : mode === "se" ? "nwse-resize" : mode === "sw" ? "nesw-resize" : "ew-resize";
  document.body.style.userSelect = "none";
}
