import { useEffect, useRef, type RefObject } from "react";

/** Night → lavender ramp shared by every dithered surface on the page. */
export const NIGHT_RAMP: readonly (readonly [number, number, number])[] = [
  [9, 9, 11],
  [13, 16, 30],
  [20, 27, 56],
  [30, 42, 90],
  [47, 66, 134],
  [77, 98, 182],
  [118, 136, 226],
  [168, 168, 255],
  [214, 208, 255],
];

/** 8×8 Bayer matrix, normalised to (0,1). */
export const BAYER8: Float32Array = (() => {
  const m = [
    0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54,
    22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29,
    53, 21,
  ];
  return Float32Array.from(m, (v) => (v + 0.5) / 64);
})();

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Deterministic hash → [0,1). */
export function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Smooth 1-D value noise. */
export function noise1(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return lerp(hash1(i), hash1(i + 1), u);
}

export function fbm1(x: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise1(x * freq + o * 19.19);
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export interface LoopFrame {
  readonly ctx: CanvasRenderingContext2D;
  /** CSS pixel size. */
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  /** Seconds since mount. */
  readonly t: number;
  readonly dt: number;
  readonly pointer: { x: number; y: number; inside: boolean };
}

interface LoopOptions {
  readonly fps?: number;
  /** Cap device pixel ratio for heavy effects. */
  readonly maxDpr?: number;
  /** Called on resize, before the next frame. */
  readonly onResize?: (width: number, height: number, dpr: number) => void;
}

/**
 * Runs `draw` on a canvas only while it is on screen and the tab is visible.
 * With prefers-reduced-motion it paints a single still frame (and repaints on resize).
 */
export function useCanvasLoop(
  draw: (frame: LoopFrame) => void,
  opts: LoopOptions = {},
): RefObject<HTMLCanvasElement | null> {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const optsRef = useRef(opts);
  optsRef.current = opts;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const reduced = prefersReducedMotion();
    const pointer = { x: -9999, y: -9999, inside: false };
    let width = 0;
    let height = 0;
    let dpr = 1;
    let raf = 0;
    let visible = false;
    let last = 0;
    const start = performance.now();
    const minFrame = 1000 / (optsRef.current.fps ?? 60);

    const paint = (now: number) => {
      const t = (now - start) / 1000;
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
      last = now;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawRef.current({ ctx, width, height, dpr, t, dt, pointer });
    };

    const tick = (now: number) => {
      raf = 0;
      if (!visible || document.hidden) return;
      if (now - last >= minFrame - 1) paint(now);
      raf = requestAnimationFrame(tick);
    };

    const start_ = () => {
      if (reduced) {
        paint(performance.now() + 4000);
        return;
      }
      if (!raf) raf = requestAnimationFrame(tick);
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, optsRef.current.maxDpr ?? 2);
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      optsRef.current.onResize?.(width, height, dpr);
      if (reduced || !raf) paint(performance.now());
    };

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    const io = new IntersectionObserver(
      ([entry]) => {
        visible = entry?.isIntersecting ?? false;
        if (visible) start_();
      },
      { rootMargin: "120px" },
    );
    io.observe(canvas);

    const onMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.inside = pointer.x >= 0 && pointer.y >= 0 && pointer.x <= rect.width && pointer.y <= rect.height;
    };
    const onLeave = () => {
      pointer.inside = false;
    };
    const onVis = () => {
      if (!document.hidden && visible) start_();
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    document.addEventListener("visibilitychange", onVis);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return ref;
}
