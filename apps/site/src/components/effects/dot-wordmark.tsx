import { useEffect, useRef, useState } from "react";
import { useCanvasLoop } from "@/lib/canvas";
import { cn } from "@/lib/utils";

/**
 * A giant wordmark built from dots. Dots near the pointer are pushed away and spring home;
 * displaced dots pick up the lavender highlighter, and a soft halftone glow follows the pointer.
 */

interface Dots {
  hx: Float32Array;
  hy: Float32Array;
  x: Float32Array;
  y: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  n: number;
  gap: number;
}

export function DotWordmark({ text, className }: { text: string; className?: string }) {
  const dots = useRef<Dots | null>(null);
  const size = useRef({ w: 0, h: 0 });
  const settled = useRef(false);
  const [fontsReady, setFontsReady] = useState(0);

  useEffect(() => {
    let alive = true;
    void document.fonts?.ready.then(() => alive && setFontsReady((n) => n + 1));
    return () => {
      alive = false;
    };
  }, []);

  const build = (w: number, h: number) => {
    size.current = { w, h };
    const gap = Math.max(5, Math.round(w / 230));
    const off = document.createElement("canvas");
    off.width = w;
    off.height = h;
    const o = off.getContext("2d", { willReadFrequently: true })!;
    const family = `"Bricolage Grotesque Variable", "Geist Variable", sans-serif`;
    // Ascender ≈ 0.76em; keep about half of the descender so "y" still reads as a y.
    let fs = h / 0.9;
    o.font = `800 ${fs}px ${family}`;
    const measured = o.measureText(text).width;
    fs = Math.min(fs, (fs * (w * 0.985)) / measured);
    o.font = `800 ${fs}px ${family}`;
    o.textAlign = "center";
    o.textBaseline = "alphabetic";
    o.fillStyle = "#fff";
    // Baseline sits low so the descender bleeds off the bottom edge.
    o.fillText(text, w / 2, h - fs * 0.12);
    const img = o.getImageData(0, 0, w, h).data;
    const hx: number[] = [];
    const hy: number[] = [];
    for (let y = gap / 2; y < h; y += gap) {
      for (let x = gap / 2; x < w; x += gap) {
        if (img[(Math.floor(y) * w + Math.floor(x)) * 4 + 3]! > 128) {
          hx.push(x);
          hy.push(y);
        }
      }
    }
    const n = hx.length;
    dots.current = {
      hx: Float32Array.from(hx),
      hy: Float32Array.from(hy),
      x: Float32Array.from(hx),
      y: Float32Array.from(hy),
      vx: new Float32Array(n),
      vy: new Float32Array(n),
      n,
      gap,
    };
    settled.current = false;
  };

  const ref = useCanvasLoop(
    ({ ctx, width, height, pointer }) => {
      if (!dots.current || size.current.w !== width || size.current.h !== height) build(width, height);
      const d = dots.current!;
      const R = Math.max(90, width * 0.075);
      const active = pointer.inside;
      if (!active && settled.current) return;

      let energy = 0;
      for (let i = 0; i < d.n; i++) {
        let fx = (d.hx[i]! - d.x[i]!) * 0.06;
        let fy = (d.hy[i]! - d.y[i]!) * 0.06;
        if (active) {
          const dx = d.x[i]! - pointer.x;
          const dy = d.y[i]! - pointer.y;
          const dist2 = dx * dx + dy * dy;
          if (dist2 < R * R) {
            const dist = Math.sqrt(dist2) || 1;
            const f = (1 - dist / R) ** 2 * 5.5;
            fx += (dx / dist) * f;
            fy += (dy / dist) * f;
          }
        }
        d.vx[i] = (d.vx[i]! + fx) * 0.8;
        d.vy[i] = (d.vy[i]! + fy) * 0.8;
        d.x[i]! += d.vx[i]!;
        d.y[i]! += d.vy[i]!;
        energy += Math.abs(d.vx[i]!) + Math.abs(d.vy[i]!);
      }
      settled.current = !active && energy < 0.5;

      ctx.clearRect(0, 0, width, height);
      if (active) {
        const g = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, R * 1.6);
        g.addColorStop(0, "rgba(185,171,255,0.16)");
        g.addColorStop(1, "rgba(185,171,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
      }
      const r = d.gap * 0.34;
      ctx.fillStyle = "rgba(236,235,230,0.92)";
      ctx.beginPath();
      const moved: number[] = [];
      for (let i = 0; i < d.n; i++) {
        const ox = d.x[i]! - d.hx[i]!;
        const oy = d.y[i]! - d.hy[i]!;
        if (ox * ox + oy * oy > 4) {
          moved.push(i);
          continue;
        }
        ctx.moveTo(d.x[i]! + r, d.y[i]!);
        ctx.arc(d.x[i]!, d.y[i]!, r, 0, Math.PI * 2);
      }
      ctx.fill();
      for (const i of moved) {
        const off = Math.min(1, Math.hypot(d.x[i]! - d.hx[i]!, d.y[i]! - d.hy[i]!) / (R * 0.5));
        // cream → lavender → hot pink as the dot is pushed further.
        const cr = Math.round(236 - off * 50 + off * off * 70);
        const cg = Math.round(235 - off * 64 - off * off * 60);
        const cb = 255 - Math.round((1 - off) * 25);
        ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
        ctx.beginPath();
        ctx.arc(d.x[i]!, d.y[i]!, r * (1 + off * 0.35), 0, Math.PI * 2);
        ctx.fill();
      }
    },
    { fps: 60, maxDpr: 2 },
  );

  // Rebuild once webfonts land so the dots use the display face (including under reduced motion).
  useEffect(() => {
    if (fontsReady) {
      dots.current = null;
      settled.current = false;
      window.dispatchEvent(new Event("resize"));
    }
  }, [fontsReady]);

  return <canvas ref={ref} role="img" aria-label={text} className={cn("block w-full", className)} />;
}
