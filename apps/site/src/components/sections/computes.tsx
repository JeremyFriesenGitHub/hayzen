import { useCallback } from "react";
import { AsciiField } from "@/components/effects/ascii-field";

/**
 * Dark ASCII band: the number the AI quotes in the hero chat (65.3% on the final for a B+),
 * rendered as a hexdump, next to the deterministic breakdown that produced it.
 */

const ROWS = [
  { k: "Assignments", w: 30, s: 88.0, note: "lowest dropped" },
  { k: "Midterm", w: 20, s: 74.0 },
  { k: "Final project", w: 20, s: 81.0 },
] as const;
const TARGET = 77; // Carleton B+ cut-off
const FINAL_WEIGHT = 30;
const earned = ROWS.reduce((sum, r) => sum + (r.w * r.s) / 100, 0);
const needed = ((TARGET - earned) / FINAL_WEIGHT) * 100;

export function Computes() {
  const paint = useCallback((ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => {
    // A faint bed so the field around the number still flickers.
    const g = ctx.createRadialGradient(w * 0.5, h * 0.52, 0, w * 0.5, h * 0.52, w * 0.6);
    g.addColorStop(0, "rgba(120,110,200,0.16)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // The computed number.
    const fs = Math.min(h * 0.78, w * 0.32);
    ctx.font = `800 ${fs}px "Bricolage Grotesque Variable", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const wobble = Math.sin(t * 1.3) * 0.04;
    ctx.fillStyle = `rgba(255,255,255,${0.92 + wobble})`;
    ctx.fillText(`${needed.toFixed(1)}%`, w / 2, h * 0.53);
  }, []);

  return (
    <section className="relative overflow-hidden border-y border-white/[0.06] bg-[#060608]">
      <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-24 sm:py-28 lg:grid-cols-[1.25fr_1fr]">
        <div className="relative aspect-[16/10] w-full overflow-hidden rounded-3xl border border-white/[0.07] bg-black">
          <AsciiField
            paintSource={paint}
            cell={9}
            charset="hex"
            label={`${needed.toFixed(1)} percent, rendered as a hexdump`}
          />
          <div className="absolute left-4 top-4 rounded-full border border-white/10 bg-black/60 px-2.5 py-1 font-mono text-[10.5px] text-white/50 backdrop-blur">
            needed on the final for a B+
          </div>
        </div>

        <div>
          <p className="eyebrow">Code computes, AI interprets</p>
          <h2 className="mt-3 font-display text-4xl font-bold tracking-[-0.03em] text-balance sm:text-5xl">The AI never does the math.</h2>
          <p className="mt-4 max-w-[48ch] text-[16px] leading-relaxed text-muted-foreground">
            Grades, CGPA what-ifs, free study slots and deadlines are calculated by tested code, using your university's grading
            scale. The model explains the result and cites where every number came from.
          </p>

          <div className="mt-8 rounded-2xl border border-white/[0.08] bg-white/[0.02] font-mono text-[12.5px]">
            {ROWS.map((r) => (
              <div key={r.k} className="flex items-center gap-3 border-b border-white/[0.06] px-4 py-2.5">
                <span className="text-white/80">{r.k}</span>
                {"note" in r && <span className="text-[10.5px] text-white/35">{r.note}</span>}
                <span className="ml-auto tabular text-white/45">
                  {r.s.toFixed(1)} × {r.w}%
                </span>
                <span className="w-12 text-right tabular text-white/85">{((r.s * r.w) / 100).toFixed(1)}</span>
              </div>
            ))}
            <div className="flex items-center gap-3 border-b border-white/[0.06] px-4 py-2.5">
              <span className="text-white/80">Target B+</span>
              <span className="ml-auto tabular text-white/45">{TARGET} − {earned.toFixed(1)}</span>
              <span className="w-12 text-right tabular text-white/85">{(TARGET - earned).toFixed(1)}</span>
            </div>
            <div className="flex items-center gap-3 px-4 py-3">
              <span className="text-highlight">Final exam needed</span>
              <span className="ml-auto tabular text-white/45">÷ {FINAL_WEIGHT}%</span>
              <span className="w-12 text-right font-semibold tabular text-highlight">{needed.toFixed(1)}%</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
