import { useRef } from "react";
import { clamp, hash1, useCanvasLoop } from "@/lib/canvas";
import { cn } from "@/lib/utils";

/**
 * Canvas2D ASCII renderer ("hexdump" mode).
 * 1. A source is painted into an offscreen canvas by `paintSource`.
 * 2. The canvas is split into `cell`px cells; each cell's luminance (+ Sobel edge emphasis) is sampled.
 * 3. Each covered cell draws a hex/binary glyph, sized and coloured by luminance, with a flicker animation.
 * 4. Post: bloom (blurred additive copy), chromatic offset, scanlines, vignette, film grain, occasional glitch slices.
 */

export interface AsciiFieldProps {
  readonly paintSource: (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => void;
  readonly cell?: number;
  readonly charset?: "hex" | "binary";
  /** RGB tint for lit glyphs. */
  readonly tint?: readonly [number, number, number];
  readonly coverage?: number; // 0..1 share of cells allowed to draw
  readonly edgeEmphasis?: number; // 0..1
  readonly contrast?: number; // 1 = none
  readonly className?: string;
  readonly label?: string;
}

const HEX = "0123456789ABCDEF";
const BIN = "01";

export function AsciiField({
  paintSource,
  cell = 12,
  charset = "hex",
  tint = [190, 176, 255],
  coverage = 0.93,
  edgeEmphasis = 0.4,
  contrast = 1.15,
  className,
  label,
}: AsciiFieldProps) {
  const state = useRef<{
    src: HTMLCanvasElement;
    post: HTMLCanvasElement;
    w: number;
    h: number;
    glitchUntil: number;
    glitchSeed: number;
  } | null>(null);

  const ref = useCanvasLoop(
    ({ ctx, width, height, dpr, t }) => {
      let s = state.current;
      if (!s || s.w !== width || s.h !== height) {
        s = {
          src: document.createElement("canvas"),
          post: document.createElement("canvas"),
          w: width,
          h: height,
          glitchUntil: 0,
          glitchSeed: 0,
        };
        state.current = s;
      }
      const cols = Math.ceil(width / cell);
      const rows = Math.ceil(height / cell);

      // 1. Source at one sample per cell.
      if (s.src.width !== cols) s.src.width = cols;
      if (s.src.height !== rows) s.src.height = rows;
      const sctx = s.src.getContext("2d", { willReadFrequently: true })!;
      sctx.setTransform(cols / width, 0, 0, rows / height, 0, 0);
      sctx.clearRect(0, 0, width, height);
      paintSource(sctx, width, height, t);
      const px = sctx.getImageData(0, 0, cols, rows).data;

      // 2. Luminance grid (with contrast) and Sobel edges.
      const lum = new Float32Array(cols * rows);
      for (let i = 0; i < cols * rows; i++) {
        const r = px[i * 4]!;
        const g = px[i * 4 + 1]!;
        const b = px[i * 4 + 2]!;
        const a = px[i * 4 + 3]! / 255;
        const l = ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255) * a;
        lum[i] = clamp((l - 0.5) * contrast + 0.5 - (1 - a) * 0.5 * (contrast - 1), 0, 1);
      }
      const at = (x: number, y: number) => lum[clamp(y, 0, rows - 1) * cols + clamp(x, 0, cols - 1)]!;

      // 3. Glyphs.
      const post = s.post;
      const pw = Math.round(width * dpr);
      const ph = Math.round(height * dpr);
      if (post.width !== pw) post.width = pw;
      if (post.height !== ph) post.height = ph;
      const p = post.getContext("2d")!;
      p.setTransform(dpr, 0, 0, dpr, 0, 0);
      p.clearRect(0, 0, width, height);
      p.textAlign = "center";
      p.textBaseline = "middle";
      const chars = charset === "hex" ? HEX : BIN;
      const step = Math.floor(t * 9); // flicker clock
      const [tr, tg, tb] = tint;

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const seed = x * 73.1 + y * 19.7;
          if (hash1(seed) > coverage) continue;
          const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
          const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
          const edge = Math.min(1, Math.sqrt(gx * gx + gy * gy) * 0.5);
          let l = clamp(at(x, y) + edge * edgeEmphasis, 0, 1);
          // Flicker: a few cells briefly dim or flare each tick.
          const fk = hash1(seed + step * 3.7);
          if (fk > 0.965) l *= 0.35;
          else if (fk < 0.012) l = Math.min(1, l + 0.35);
          if (l < 0.1) continue;
          const glyphIndex = Math.floor(hash1(seed * 1.31 + Math.floor((step + hash1(seed) * 40) / 6)) * chars.length);
          const size = cell * (0.62 + l * 0.42);
          p.font = `${l > 0.6 ? 600 : 400} ${size.toFixed(1)}px "Geist Mono Variable", ui-monospace, monospace`;
          const k = 0.25 + l * 0.85;
          p.fillStyle = `rgba(${Math.round(tr * k + l * 40)},${Math.round(tg * k + l * 40)},${Math.round(tb * k + l * 30)},${(0.12 + l * l * 0.88).toFixed(3)})`;
          p.fillText(chars[glyphIndex]!, x * cell + cell / 2, y * cell + cell / 2 + 0.5);
        }
      }

      // 4. Composite + post effects.
      ctx.clearRect(0, 0, width, height);
      // Bloom.
      ctx.save();
      ctx.filter = "blur(6px)";
      ctx.globalAlpha = 0.4;
      ctx.globalCompositeOperation = "lighter";
      ctx.drawImage(post, 0, 0, width, height);
      ctx.restore();
      // Chromatic aberration: faint red/blue ghosts.
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.12;
      ctx.filter = "sepia(1) saturate(6) hue-rotate(-50deg)";
      ctx.drawImage(post, -1.6, 0, width, height);
      ctx.filter = "sepia(1) saturate(6) hue-rotate(170deg)";
      ctx.drawImage(post, 1.6, 0, width, height);
      ctx.restore();
      ctx.drawImage(post, 0, 0, width, height);

      // Glitch: every few seconds shift a handful of horizontal slices.
      if (t > s.glitchUntil + 2.5 + hash1(Math.floor(t)) * 3) {
        s.glitchUntil = t + 0.18;
        s.glitchSeed = t;
      }
      if (t < s.glitchUntil) {
        for (let i = 0; i < 4; i++) {
          const sy = hash1(s.glitchSeed * 13 + i) * height;
          const sh = 4 + hash1(s.glitchSeed * 7 + i) * 18;
          const sx = (hash1(s.glitchSeed * 3 + i) - 0.5) * 30;
          ctx.drawImage(post, 0, sy * dpr, post.width, sh * dpr, sx, sy, width, sh);
        }
      }

      // Scanlines.
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      for (let y = 0; y < height; y += 3) ctx.fillRect(0, y, width, 1);
      // Vignette.
      const vg = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.25, width / 2, height / 2, Math.max(width, height) * 0.72);
      vg.addColorStop(0, "rgba(9,9,11,0)");
      vg.addColorStop(1, "rgba(9,9,11,0.85)");
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, width, height);
      // Film grain.
      ctx.fillStyle = "rgba(255,255,255,0.035)";
      for (let i = 0; i < 260; i++) {
        ctx.fillRect(hash1(t * 61 + i) * width, hash1(t * 17 + i * 3.3) * height, 1, 1);
      }
    },
    { fps: 24, maxDpr: 2 },
  );

  return <canvas ref={ref} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} className={cn("block h-full w-full", className)} />;
}
