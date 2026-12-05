import { useRef } from "react";
import { BAYER8, NIGHT_RAMP, clamp, fbm1, hash1, lerp, useCanvasLoop } from "@/lib/canvas";
import { cn } from "@/lib/utils";

/**
 * Night ridgelines rendered with ordered (Bayer) dithering into the night ramp:
 * a dark take on a pixel-dithered mountain footer. A prism lens follows the pointer:
 * inside it the dither brightens and its rim splits into a thin rainbow caustic.
 */

interface Ridge {
  readonly base: number; // horizon as a fraction of height (0 top → 1 bottom)
  readonly amp: number;
  readonly freq: number;
  readonly seed: number;
  readonly tone: number; // base luminance 0..1
  readonly drift: number; // px of low-res parallax per second
}

const RIDGES: readonly Ridge[] = [
  { base: 0.4, amp: 0.3, freq: 1.4, seed: 3.1, tone: 0.42, drift: 0.6 },
  { base: 0.54, amp: 0.26, freq: 1.9, seed: 11.7, tone: 0.3, drift: 1.1 },
  { base: 0.68, amp: 0.22, freq: 2.4, seed: 27.3, tone: 0.2, drift: 1.8 },
  { base: 0.82, amp: 0.18, freq: 3, seed: 41.9, tone: 0.11, drift: 2.6 },
];

const PIXEL = 3; // CSS px per dither cell

function hsl(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

export function DitherHills({ className, lens = true }: { className?: string; lens?: boolean }) {
  const buf = useRef<{ img: ImageData; off: HTMLCanvasElement; heights: Float32Array[] } | null>(null);
  const lensState = useRef({ x: 0, y: 0, a: 0 });

  const ref = useCanvasLoop(
    ({ ctx, width, height, t, pointer }) => {
      const w = Math.ceil(width / PIXEL);
      const h = Math.ceil(height / PIXEL);
      let b = buf.current;
      if (!b || b.img.width !== w || b.img.height !== h) {
        const off = document.createElement("canvas");
        off.width = w;
        off.height = h;
        b = {
          off,
          img: new ImageData(w, h),
          heights: RIDGES.map(() => new Float32Array(w)),
        };
        buf.current = b;
      }
      const { img, off, heights } = b;
      const data = img.data;

      // Ridge profiles for this frame.
      for (let r = 0; r < RIDGES.length; r++) {
        const ridge = RIDGES[r]!;
        const row = heights[r]!;
        const shift = (t * ridge.drift) / w;
        for (let x = 0; x < w; x++) {
          const u = x / w + shift;
          const n = fbm1(u * ridge.freq * 2.2 + ridge.seed, 4);
          // Sharpen peaks a touch so the silhouette reads as mountains, not dunes.
          const peak = Math.pow(n, 1.35);
          row[x] = (ridge.base - peak * ridge.amp + ridge.amp * 0.35) * h;
        }
      }

      // Lens follows the pointer with easing.
      const L = lensState.current;
      const target = lens && pointer.inside ? 1 : 0;
      L.a = lerp(L.a, target, 0.08);
      if (pointer.inside) {
        L.x = L.a < 0.02 ? pointer.x / PIXEL : lerp(L.x, pointer.x / PIXEL, 0.16);
        L.y = L.a < 0.02 ? pointer.y / PIXEL : lerp(L.y, pointer.y / PIXEL, 0.16);
      }
      const lensR = Math.min(70, w * 0.09);
      const ramp = NIGHT_RAMP;
      const levels = ramp.length - 1;

      for (let y = 0; y < h; y++) {
        const by = (y & 7) << 3;
        for (let x = 0; x < w; x++) {
          // Find the nearest ridge whose silhouette covers this pixel (front-most wins).
          let lum = 0;
          let layer = -1;
          for (let r = RIDGES.length - 1; r >= 0; r--) {
            const top = heights[r]![x]!;
            if (y >= top) {
              layer = r;
              const ridge = RIDGES[r]!;
              const depth = (y - top) / h; // distance below the crest
              const left = heights[r]![Math.max(0, x - 2)]!;
              const right = heights[r]![Math.min(w - 1, x + 2)]!;
              const slope = (left - right) / 4; // >0: rising to the right → facing the moon (left)
              lum = ridge.tone + clamp(slope * 0.11, -0.12, 0.22) - depth * 0.9;
              // Moonlit crest line.
              if (y - top < 1.5) lum += 0.3 - r * 0.05;
              // Mist pooling in valleys behind the next ridge.
              lum += Math.max(0, 0.08 - depth) * 0.6;
              break;
            }
          }
          if (layer < 0) {
            // Sky: dark, a faint moon glow upper-left, sparse stars.
            const gx = x / w - 0.22;
            const gy = y / h - 0.16;
            lum = 0.01 + Math.max(0, 0.16 - Math.sqrt(gx * gx * 0.6 + gy * gy)) * 0.5 + (y / h) * 0.07;
            const star = hash1(x * 7.13 + y * 91.7);
            if (star > 0.9982 && y < h * 0.55) {
              const tw = 0.5 + 0.5 * Math.sin(t * (1.5 + star * 4) + x);
              lum = 0.55 + tw * 0.4;
            }
          }

          // Prism lens.
          let rim = 0;
          if (L.a > 0.01) {
            const dx = x - L.x;
            const dy = (y - L.y) * 1.25;
            const d = Math.sqrt(dx * dx + dy * dy);
            if (d < lensR * 1.25) {
              const inside = clamp(1 - d / lensR, 0, 1);
              lum += inside * 0.22 * L.a;
              const band = Math.abs(d - lensR);
              rim = Math.max(0, 1 - band / 2.2) * L.a;
            }
          }

          const thr = BAYER8[by + (x & 7)]!;
          const q = clamp(Math.floor(clamp(lum, 0, 1) * levels + thr), 0, levels);
          let [cr, cg, cb] = ramp[q]!;
          if (rim > 0.05) {
            const ang = Math.atan2(y - L.y, x - L.x);
            const [hr, hg, hb] = hsl(((ang / Math.PI) * 180 + 360 + t * 40) % 360, 0.85, 0.7);
            cr = lerp(cr, hr, rim);
            cg = lerp(cg, hg, rim);
            cb = lerp(cb, hb, rim);
          }
          const i = (y * w + x) * 4;
          data[i] = cr;
          data[i + 1] = cg;
          data[i + 2] = cb;
          data[i + 3] = 255;
        }
      }

      off.getContext("2d")!.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(off, 0, 0, w * PIXEL, h * PIXEL);
    },
    { fps: 30, maxDpr: 2 },
  );

  return <canvas ref={ref} aria-hidden className={cn("block h-full w-full", className)} />;
}
