import { Check, GraduationCap, HardDrive, KeyRound, Layers, PenLine, Plug, RotateCcw, Tablet, X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

function Tile({
  icon,
  title,
  body,
  className,
  children,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn("card relative flex flex-col overflow-hidden p-6 sm:p-7", className)}>
      <div className="flex size-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-highlight">{icon}</div>
      <h3 className="mt-5 font-display text-xl font-semibold tracking-tight">{title}</h3>
      <p className="mt-2 max-w-[44ch] text-[15px] leading-relaxed text-muted-foreground">{body}</p>
      {children && <div aria-hidden className="mt-6 flex-1">{children}</div>}
    </div>
  );
}

export function Features() {
  return (
    <section id="features" className="relative scroll-mt-24 border-t border-white/[0.06]">
      <div className="mx-auto max-w-6xl px-4 py-24 sm:py-32">
        <p className="eyebrow">What you get</p>
        <h2 className="mt-3 max-w-3xl font-display text-4xl font-bold tracking-[-0.03em] text-balance sm:text-5xl">
          Everything about your semester in one place, and it stays on your laptop.
        </h2>

        <div className="mt-12 grid gap-4 md:grid-cols-6">
          <Tile
            className="md:col-span-4"
            icon={<GraduationCap className="size-4" />}
            title="One sign-in, whole semester"
            body="One click signs in and syncs Brightspace courses, grades, and content alongside Banner SIS timetables, exams, CGPA, and uAchieve degree audits—automatically merging companion Lab and Tutorial shells into their parent course."
          >
            <div className="grid gap-2 sm:grid-cols-3">
              {[
                { name: "Brightspace", detail: "Courses, grades & files" },
                { name: "Banner SIS", detail: "Timetable, exams & CGPA" },
                { name: "uAchieve", detail: "Degree audit progress" },
              ].map((s) => (
                <div key={s.name} className="rounded-xl border border-white/[0.07] bg-black/30 px-3.5 py-2.5">
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-white/85">
                    <span className="size-1.5 rounded-full bg-ok" />
                    {s.name}
                  </div>
                  <div className="mt-1 text-[11.5px] text-white/45">{s.detail}</div>
                </div>
              ))}
            </div>
          </Tile>

          <Tile
            className="md:col-span-2"
            icon={<HardDrive className="size-4" />}
            title="Local-first, 100% free"
            body="Open source and stored in SQLite on your own disk. Nothing leaves your computer unless you send a question to a cloud AI."
          >
            <div className="font-mono text-[11.5px] leading-6 text-white/45">
              <div>~/hayzen-data/</div>
              <div className="pl-4 text-white/75">hayzen.db</div>
              <div className="pl-4">files/</div>
            </div>
          </Tile>

          <Tile
            className="md:col-span-3"
            icon={<PenLine className="size-4" />}
            title="Resizable Side View & flashcards"
            body="Read PDF, PPTX, DOCX, and Markdown materials beside your chat with BM25 full-text search, semantic highlights, FSRS spaced-repetition flashcards, and drag-and-drop into AI context chips."
          >
            <div className="flex flex-wrap gap-2 font-mono text-[11px] text-white/60">
              {["PDF · PPTX · DOCX · MD", "BM25 search", "Semantic highlights", "FSRS flashcards", "Drag into chat"].map((tag) => (
                <span key={tag} className="rounded-lg border border-white/[0.08] bg-black/30 px-2.5 py-1">
                  {tag}
                </span>
              ))}
            </div>
          </Tile>

          <Tile
            className="md:col-span-3"
            icon={<Tablet className="size-4" />}
            title="Zero-App-Store iPad companion"
            body="Scan a QR code over local Wi-Fi and tap Add to Home Screen in Safari for live Apple Pencil ink and Follow-Me page sync. No App Store, Mac, or Apple Developer account needed."
          >
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-white/60">
              <span className="rounded-lg border border-white/[0.08] bg-black/30 px-2.5 py-1 text-highlight">QR pair on Wi-Fi</span>
              <span className="text-white/25">→</span>
              <span className="rounded-lg border border-white/[0.08] bg-black/30 px-2.5 py-1">Safari · Add to Home Screen</span>
              <span className="text-white/25">→</span>
              <span className="rounded-lg border border-white/[0.08] bg-black/30 px-2.5 py-1 text-ok">Live Apple Pencil sync</span>
            </div>
          </Tile>

          <Tile
            className="md:col-span-4"
            icon={<RotateCcw className="size-4" />}
            title="Nothing changes without your OK"
            body="When an announcement moves a deadline or the AI suggests an edit, it lands in your Inbox as a change. Approve it, dismiss it, or undo it later."
          >
            <div className="space-y-2">
              {[
                { t: "Midterm 1 weight 20% → 25%", c: "SYSC 2310", state: "pending" },
                { t: "Assignment 3 due Wed → Fri", c: "COMP 3005", state: "approved" },
              ].map((r) => (
                <div key={r.t} className="flex items-center gap-3 rounded-xl border border-white/[0.07] bg-black/30 px-3.5 py-2.5 text-[13px]">
                  <span className="font-mono text-[10.5px] text-white/40">{r.c}</span>
                  <span className="truncate text-white/85">{r.t}</span>
                  {r.state === "pending" ? (
                    <span className="ml-auto flex shrink-0 gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-black">
                        <Check className="size-3" /> Approve
                      </span>
                      <span className="inline-flex items-center rounded-md border border-white/12 px-1.5 py-0.5 text-white/50">
                        <X className="size-3" />
                      </span>
                    </span>
                  ) : (
                    <span className="ml-auto shrink-0 text-[11px] text-ok">Approved · Undo</span>
                  )}
                </div>
              ))}
            </div>
          </Tile>

          <Tile
            className="md:col-span-2"
            icon={<KeyRound className="size-4" />}
            title="Secrets stay locked"
            body="API keys and sign-in tokens are encrypted with your operating system's keychain and never shown to the AI."
          />

          <Tile
            className="md:col-span-3"
            icon={<Plug className="size-4" />}
            title="Use it from other AI apps"
            body="Turn on the local MCP server and Claude Desktop, Cursor, or any MCP client can read your semester. It's off until you switch it on, and read-only."
          >
            <pre className="overflow-x-auto rounded-xl border border-white/[0.07] bg-black/40 p-3.5 font-mono text-[11.5px] leading-5 text-white/55">
              <span className="text-white/35">{"// claude_desktop_config.json"}</span>
              {"\n"}
              {'"hayzen": { "url": "http://127.0.0.1:…/mcp" }'}
            </pre>
          </Tile>

          <Tile
            className="md:col-span-3"
            icon={<Layers className="size-4" />}
            title="Light on your laptop"
            body="Sync runs in one hidden window that closes as soon as it's done, and the database runs off the main thread. Hayzen stays out of the way while you work."
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/[0.07] bg-black/30 p-3.5">
                <div className="font-display text-2xl font-semibold tabular">0 MB</div>
                <div className="mt-0.5 text-[12px] text-white/45">sync browser when idle</div>
              </div>
              <div className="rounded-xl border border-white/[0.07] bg-black/30 p-3.5">
                <div className="font-display text-2xl font-semibold tabular">$0</div>
                <div className="mt-0.5 text-[12px] text-white/45">to use Hayzen itself</div>
              </div>
            </div>
          </Tile>
        </div>
      </div>
    </section>
  );
}
