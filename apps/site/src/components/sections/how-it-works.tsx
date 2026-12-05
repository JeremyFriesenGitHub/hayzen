import { Check, Loader2 } from "lucide-react";
import type { ReactNode } from "react";

function Step({ n, title, body, children }: { n: string; title: string; body: string; children: ReactNode }) {
  return (
    <li className="card group relative flex flex-col overflow-hidden p-6">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-xl font-semibold tracking-tight">{title}</h3>
        <span className="flex size-8 items-center justify-center rounded-full bg-highlight font-mono text-[12px] font-semibold text-[#15112b]">{n}</span>
      </div>
      <p className="mt-2 max-w-[34ch] text-[15px] leading-relaxed text-muted-foreground">{body}</p>
      <div aria-hidden className="mt-6 flex-1 rounded-2xl border border-white/[0.07] bg-black/30 p-4">
        {children}
      </div>
    </li>
  );
}

export function HowItWorks() {
  return (
    <section id="how" className="mx-auto max-w-6xl scroll-mt-24 px-4 py-24 sm:py-32">
      <p className="eyebrow">How it works</p>
      <h2 className="mt-3 max-w-2xl font-display text-4xl font-bold tracking-[-0.03em] text-balance sm:text-5xl">
        Three steps, then it keeps itself up to date.
      </h2>

      <ol className="mt-12 grid gap-4 md:grid-cols-3">
        <Step n="01" title="Install" body="Download the desktop app. There's no account to make, no card, and nothing to host.">
          <div className="font-mono text-[12px] leading-6 text-white/60">
            <div>
              <span className="text-highlight">›</span> Hayzen-Setup.exe
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
              <div className="h-full w-full origin-left animate-[grow_2.4s_ease-out_infinite] rounded-full bg-highlight" />
            </div>
            <div className="mt-2 text-white/40">Installed · opens to Today</div>
          </div>
        </Step>

        <Step n="02" title="Sign in & sync" body="One click opens your university's login page inside Hayzen. Brightspace, SIS, and degree audit sync together—with companion labs and tutorials merged automatically.">
          <ul className="space-y-2.5 text-[13px]">
            {[
              { s: "Brightspace", d: "courses, grades, content", done: true },
              { s: "Carleton Central", d: "timetable, exams, CGPA", done: true },
              { s: "myAudit", d: "degree audit", done: false },
            ].map((r) => (
              <li key={r.s} className="flex items-center gap-2.5">
                {r.done ? (
                  <span className="flex size-4 items-center justify-center rounded-full bg-ok/15 text-ok">
                    <Check className="size-2.5" strokeWidth={3} />
                  </span>
                ) : (
                  <Loader2 className="size-4 animate-spin text-highlight" />
                )}
                <span className="text-white/85">{r.s}</span>
                <span className="ml-auto text-[11.5px] text-white/35">{r.d}</span>
              </li>
            ))}
          </ul>
        </Step>

        <Step n="03" title="Study & ask anything" body="Drop PDFs or slides into the Side View, build FSRS flashcards, or ask Claude, ChatGPT, Gemini, or Ollama—every answer cites where it came from.">
          <div className="space-y-2.5 text-[12.5px]">
            <div className="ml-auto w-fit rounded-2xl rounded-br-md bg-white/[0.08] px-3 py-1.5 text-white/85">When can I study for STAT this week?</div>
            <div className="w-fit max-w-[95%] rounded-2xl rounded-bl-md border border-white/10 px-3 py-1.5 leading-relaxed text-white/70">
              Tuesday 2–4 pm and Wednesday after your lab are free. Quiz 5 is Friday.{" "}
              <span className="whitespace-nowrap font-mono text-[10px] text-highlight">[S] Timetable</span>
            </div>
          </div>
        </Step>
      </ol>
    </section>
  );
}
