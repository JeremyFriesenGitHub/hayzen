import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { observeResize } from "~/lib/observeResize";

export interface PageStackHandle {
  readonly scrollToPage: (page: number) => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const GAP = 16;

/**
 * A vertical stack of pages, the way a notebook app scrolls: fit-to-width, pinch to zoom, only the
 * pages near the screen rendered. The Pencil never scrolls it; a palm resting on the glass while
 * the Pencil writes doesn't either.
 */
export function PageStack({
  count,
  aspectOf,
  renderPage,
  onVisiblePage,
  onPosition,
  penDown,
  handleRef,
  initialPage,
  footer,
  maxWidth = 920,
}: {
  readonly count: number;
  /** Height / width of page `n` (1-based). */
  readonly aspectOf: (n: number) => number;
  readonly renderPage: (n: number, width: number, near: boolean) => ReactNode;
  readonly onVisiblePage?: ((n: number) => void) | undefined;
  /** Every scroll: the page under the reading line (40% down) and how far down that page it sits, 0..1. */
  readonly onPosition?: ((n: number, offset: number) => void) | undefined;
  /** True while a stroke is in progress: touches can't scroll the page then. */
  readonly penDown: boolean;
  readonly handleRef?: ((handle: PageStackHandle | null) => void) | undefined;
  /** Page to start on, applied once the stack has a width. */
  readonly initialPage?: number | undefined;
  /** Shown after the last page, at the page's width (a notebook's "add page"). */
  readonly footer?: ((width: number) => ReactNode) | undefined;
  readonly maxWidth?: number;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [near, setNear] = useState<ReadonlySet<number>>(new Set([1, 2]));
  const penDownRef = useRef(penDown);
  penDownRef.current = penDown;
  const pendingScroll = useRef<{ left: number; top: number } | null>(null);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    return observeResize(el, () => setViewport(el.clientWidth));
  }, []);

  const fit = Math.max(0, Math.min(viewport - GAP * 2, maxWidth));
  const width = Math.round(fit * zoom);

  // Which pages are near the screen (rendered) and which one is being read.
  const visibleRef = useRef(0);
  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const top = el.scrollTop;
    const bottom = top + el.clientHeight;
    const reading = top + el.clientHeight * 0.4;
    const next = new Set<number>();
    let current = 1;
    let offset = 0;
    for (const node of el.querySelectorAll<HTMLElement>("[data-stack-page]")) {
      const n = Number(node.dataset.stackPage);
      const pTop = node.offsetTop;
      const pBottom = pTop + node.offsetHeight;
      if (pBottom > top - el.clientHeight && pTop < bottom + el.clientHeight) next.add(n);
      if (pTop <= reading) {
        current = n;
        offset = Math.min(1, Math.max(0, (reading - pTop) / Math.max(1, node.offsetHeight)));
      }
    }
    onPosition?.(current, offset);
    setNear((prev) => (prev.size === next.size && [...next].every((n) => prev.has(n)) ? prev : next));
    if (current !== visibleRef.current) {
      visibleRef.current = current;
      onVisiblePage?.(current);
    }
  }, [onVisiblePage, onPosition]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    measure();
    return () => {
      el.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [measure, count, width]);

  const startApplied = useRef(false);
  useLayoutEffect(() => {
    if (startApplied.current || width <= 0) return;
    startApplied.current = true;
    const node = initialPage && initialPage > 1 ? scroller.current?.querySelector<HTMLElement>(`[data-stack-page="${initialPage}"]`) : null;
    if (node && scroller.current) scroller.current.scrollTop = node.offsetTop - GAP;
  }, [width, initialPage]);

  useLayoutEffect(() => {
    const el = scroller.current;
    const target = pendingScroll.current;
    if (!el || !target) return;
    pendingScroll.current = null;
    el.scrollLeft = target.left;
    el.scrollTop = target.top;
  }, [zoom]);

  // Pencil never scrolls; palms can't scroll mid-stroke; two fingers pinch-zoom the whole stack.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let pinch: { dist: number; zoom: number; midX: number; midY: number; scale: number } | null = null;
    const isStylus = (e: TouchEvent) => Array.from(e.touches).some((t) => (t as Touch & { touchType?: string }).touchType === "stylus");
    const distance = (e: TouchEvent) => Math.hypot(e.touches[0]!.clientX - e.touches[1]!.clientX, e.touches[0]!.clientY - e.touches[1]!.clientY);
    const onStart = (e: TouchEvent) => {
      if (isStylus(e) || penDownRef.current) {
        e.preventDefault();
        return;
      }
      if (e.touches.length === 2) {
        const box = el.getBoundingClientRect();
        pinch = {
          dist: distance(e),
          zoom,
          midX: (e.touches[0]!.clientX + e.touches[1]!.clientX) / 2 - box.left,
          midY: (e.touches[0]!.clientY + e.touches[1]!.clientY) / 2 - box.top,
          scale: 1,
        };
      }
    };
    const onMove = (e: TouchEvent) => {
      if (isStylus(e) || penDownRef.current) {
        e.preventDefault();
        return;
      }
      if (!pinch || e.touches.length !== 2 || !column.current) return;
      e.preventDefault();
      pinch.scale = Math.min(MAX_ZOOM / pinch.zoom, Math.max(MIN_ZOOM / pinch.zoom, distance(e) / pinch.dist));
      column.current.style.transformOrigin = `${el.scrollLeft + pinch.midX}px ${el.scrollTop + pinch.midY}px`;
      column.current.style.transform = `scale(${pinch.scale})`;
    };
    const onEnd = (e: TouchEvent) => {
      if (!pinch || e.touches.length >= 2) return;
      const p = pinch;
      pinch = null;
      if (column.current) column.current.style.transform = "";
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, p.zoom * p.scale));
      if (Math.abs(nextZoom - p.zoom) < 0.01) return;
      const f = nextZoom / p.zoom;
      pendingScroll.current = {
        left: Math.max(0, (el.scrollLeft + p.midX) * f - p.midX),
        top: Math.max(0, (el.scrollTop + p.midY) * f - p.midY),
      };
      setZoom(nextZoom);
    };
    el.addEventListener("touchstart", onStart, { passive: false });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [zoom]);

  useEffect(() => {
    handleRef?.({
      scrollToPage: (page) => {
        const node = scroller.current?.querySelector<HTMLElement>(`[data-stack-page="${page}"]`);
        if (node && scroller.current) scroller.current.scrollTop = node.offsetTop - GAP;
      },
    });
    return () => handleRef?.(null);
  }, [handleRef]);

  const pages: ReactNode[] = [];
  for (let n = 1; n <= count; n++) {
    const height = Math.round(width * aspectOf(n));
    pages.push(
      <div key={n} data-stack-page={n} className="relative flex-none shadow-[0_1px_3px_rgb(0_0_0/0.12),0_8px_24px_-12px_rgb(0_0_0/0.25)]" style={{ width, height }}>
        {width > 0 && renderPage(n, width, near.has(n))}
      </div>,
    );
  }

  return (
    <div ref={scroller} className="hz-desk relative min-h-0 flex-1 overflow-auto overscroll-contain">
      <div ref={column} className="mx-auto flex w-max min-w-full flex-col items-center" style={{ gap: GAP, padding: GAP }}>
        {pages}
        {width > 0 && footer?.(width)}
      </div>
    </div>
  );
}
