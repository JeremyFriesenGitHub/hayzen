import { ArrowRight, CalendarDays, Check, FileText, Home, Inbox, MessageSquare, Sparkles, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A faithful sketch of the desktop app's Today view, using the same sample courses as the app's
 * demo mode (packages/core/src/demo.ts). It is an illustration, so it is aria-hidden; the copy
 * around it says the same things in words.
 */

const COURSE = {
  "COMP 3005": "bg-[#8fb7a0]",
  "SYSC 2310": "bg-[#c5a3c8]",
  "STAT 2507": "bg-[#8fa6d6]",
  "PHIL 2001": "bg-[#d7b56d]",
} as const;

function Code({ code }: { code: keyof typeof COURSE }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-white/70">
      <span className={cn("size-1.5 rounded-full", COURSE[code])} />
      {code}
    </span>
  );
}

export function AppWindow({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("relative select-none", className)}>
      <div className="overflow-hidden rounded-[18px] border border-white/12 bg-[#0e0e12]/95 shadow-[0_40px_120px_-20px_rgba(0,0,0,0.9),0_0_0_1px_rgba(255,255,255,0.04)_inset] backdrop-blur">
        {/* Title bar */}
        <div className="flex h-9 items-center gap-2 border-b border-white/[0.06] px-4">
          <span className="size-2.5 rounded-full bg-white/15" />
          <span className="size-2.5 rounded-full bg-white/15" />
          <span className="size-2.5 rounded-full bg-white/15" />
          <span className="mx-auto font-mono text-[10.5px] text-white/35">Hayzen — Today</span>
        </div>

        <div className="grid grid-cols-[148px_1fr] md:grid-cols-[148px_1fr_280px]">
          {/* Rail */}
          <div className="hidden flex-col gap-0.5 border-r border-white/[0.06] p-2.5 text-[12px] text-white/55 sm:flex">
            {[
              { i: Home, l: "Today", on: true },
              { i: CalendarDays, l: "Calendar" },
              { i: FileText, l: "Courses" },
              { i: Inbox, l: "Inbox", badge: "1" },
              { i: MessageSquare, l: "Ask" },
            ].map(({ i: Icon, l, on, badge }) => (
              <div key={l} className={cn("flex items-center gap-2 rounded-lg px-2.5 py-1.5", on && "bg-highlight/15 text-highlight")}>
                <Icon className="size-3.5" />
                {l}
                {badge && <span className="ml-auto rounded-full bg-highlight/20 px-1.5 font-mono text-[9.5px] text-highlight">{badge}</span>}
              </div>
            ))}
          </div>

          {/* Today */}
          <div className="col-span-2 space-y-3 p-4 sm:col-span-1 sm:p-5">
            <div className="flex items-baseline justify-between">
              <div className="font-display text-[22px] font-semibold tracking-tight text-white">Thursday</div>
              <div className="font-mono text-[10.5px] text-white/40">Week 9 · Fall 2026</div>
            </div>

            {/* Change notice */}
            <div className="rounded-xl border border-highlight/25 bg-highlight/[0.07] p-3">
              <div className="flex items-center gap-2 text-[11px] text-highlight">
                <Sparkles className="size-3" /> Change found in a professor's announcement
              </div>
              <div className="mt-1.5 text-[13px] text-white/90">
                Assignment 3 moved to <span className="text-white/40 line-through">Wed 11:59 pm</span>{" "}
                <span className="font-medium text-white">Fri 11:59 pm</span>
              </div>
              <div className="mt-2.5 flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-medium text-black">
                  <Check className="size-3" /> Approve
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-white/12 px-2 py-1 text-[11px] text-white/60">
                  <X className="size-3" /> Dismiss
                </span>
                <span className="ml-auto"><Code code="COMP 3005" /></span>
              </div>
            </div>

            {/* Next class */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                <div className="text-[10.5px] text-white/40">Next class · in 25 min</div>
                <div className="mt-1 text-[13px] font-medium text-white">Lab 4 · FSMs</div>
                <div className="mt-1.5 flex items-center justify-between">
                  <Code code="SYSC 2310" />
                  <span className="font-mono text-[10.5px] text-white/45 tabular">10:05</span>
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                <div className="text-[10.5px] text-white/40">Current grade</div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="font-display text-[22px] font-semibold text-white tabular">82.0</span>
                  <span className="text-[11px] text-white/45">A-</span>
                </div>
                <Code code="COMP 3005" />
              </div>
            </div>

            {/* Deadlines */}
            <div className="rounded-xl border border-white/[0.07]">
              {[
                { c: "STAT 2507" as const, t: "Quiz 5: Normal Approximation", d: "Tomorrow", w: "5%", urgent: true },
                { c: "COMP 3005" as const, t: "Assignment 3: Query Optimization", d: "Fri", w: "10%" },
                { c: "PHIL 2001" as const, t: "Problem Set 2: Natural Deduction", d: "Mon", w: "10%" },
              ].map((r, i) => (
                <div key={r.t} className={cn("flex items-center gap-3 px-3 py-2.5", i > 0 && "border-t border-white/[0.06]")}>
                  <span className="size-3.5 shrink-0 rounded-[4px] border border-white/20" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] text-white/90">{r.t}</div>
                    <Code code={r.c} />
                  </div>
                  <div className="text-right">
                    <div className={cn("text-[11px] tabular", r.urgent ? "text-warn" : "text-white/60")}>{r.d}</div>
                    <div className="font-mono text-[10px] text-white/35">{r.w}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Ask panel */}
          <div className="hidden flex-col border-l border-white/[0.06] bg-white/[0.015] p-4 md:flex">
            <div className="text-[11px] text-white/40">Ask Hayzen · Claude</div>
            <div className="mt-3 self-end rounded-2xl rounded-br-md bg-white/[0.08] px-3 py-2 text-[12px] text-white/90">
              What do I need on the COMP 3005 final for a B+?
            </div>
            <div className="mt-3 space-y-2 text-[12px] leading-relaxed text-white/75">
              <p>
                You need <span className="rounded bg-highlight/20 px-1 font-medium text-highlight tabular">65.3%</span> on the final exam
                (worth 30%) to finish at 77, a B+.
              </p>
              <p className="text-white/55">Your lowest assignment is dropped, as the outline says.</p>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <span className="rounded-md border border-white/10 px-1.5 py-0.5 font-mono text-[10px] text-white/50">[S] Grades</span>
                <span className="rounded-md border border-white/10 px-1.5 py-0.5 font-mono text-[10px] text-white/50">[S] Course outline p.3</span>
              </div>
            </div>
            <div className="mt-auto space-y-2">
              <div className="flex flex-wrap gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-md border border-highlight/25 bg-highlight/10 px-2 py-0.5 font-mono text-[10px] text-highlight">
                  <FileText className="size-2.5" /> Lecture 7 · Indexing.pdf
                </span>
              </div>
              <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-[11.5px] text-white/35">
                Ask or drop a PDF…
                <ArrowRight className="ml-auto size-3.5" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
