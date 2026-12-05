import type { ChatMessage, ChatThread, SourceId, ThreadId } from "@hayzen/contracts";
import { evaluateCourseGrades, selectToday, universityLetterGrade } from "@hayzen/core";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { AlertTriangle, ArrowUp, Check, Inbox, Loader2, MessageSquarePlus, Square, Wrench } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { InlineError } from "~/components/bits";
import { cx, relativeTime } from "~/lib/format";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useNow, useSemester, useUi } from "~/state/store";

// ── Rendering: tiny, safe markdown subset + [S:id] citation badges ───────────
const INLINE = /(\[S:[A-Za-z0-9_.:-]+\]|\*\*[^*]+\*\*|`[^`]+`)/g;

function Citation({ id, index, verified }: { readonly id: string; readonly index: number; readonly verified: boolean | null }) {
  const { openEvidence, evidenceId } = useUi();
  const semester = useSemester();
  const src = semester.sources.find((s) => s.id === id);
  if (verified === false) {
    return (
      <span title="This citation didn't match any source Hayzen looked at, so it was not verified." className="mx-0.5 inline-flex h-[1.15rem] items-center rounded bg-amber-soft px-1 align-[0.1em] text-[0.68rem] font-bold text-amber line-through">
        {index}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => openEvidence(id as SourceId)}
      title={src?.title ?? "Open source"}
      aria-label={`Source ${index}${src ? `: ${src.title}` : ""}`}
      className={cx(
        "nums mx-0.5 inline-flex h-[1.15rem] min-w-[1.15rem] items-center justify-center rounded px-1 align-[0.1em] text-[0.68rem] font-bold transition-colors",
        evidenceId === id ? "bg-hl-ink text-paper" : "bg-hl text-hl-ink hover:bg-hl-ink hover:text-paper",
      )}
    >
      {index}
    </button>
  );
}

function renderInline(text: string, cite: (id: string) => ReactNode): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (!part) return null;
    if (part.startsWith("[S:")) return <Fragment key={i}>{cite(part.slice(3, -1))}</Fragment>;
    if (part.startsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`")) return <code key={i} className="rounded bg-oat px-1 text-[0.85em]">{part.slice(1, -1)}</code>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

function MessageBody({ content, verifiedIds, streaming }: { readonly content: string; readonly verifiedIds: ReadonlyArray<string> | null; readonly streaming?: boolean }) {
  const order = useMemo(() => {
    const ids: string[] = [];
    for (const m of content.matchAll(/\[S:([A-Za-z0-9_.:-]+)\]/g)) if (m[1] && !ids.includes(m[1])) ids.push(m[1]);
    return ids;
  }, [content]);
  const cite = (id: string) => (
    <Citation id={id} index={order.indexOf(id) + 1} verified={verifiedIds === null ? null : verifiedIds.includes(id)} />
  );
  const blocks = content.split(/\n{2,}/);
  return (
    <div className={cx("space-y-2.5 text-[0.94rem] leading-relaxed", streaming && "caret")}>
      {blocks.map((block, bi) => {
        const lines = block.split("\n");
        if (lines.every((l) => /^\s*([-*]|\d+\.)\s+/.test(l))) {
          const ordered = /^\s*\d+\./.test(lines[0] ?? "");
          const Tag = ordered ? "ol" : "ul";
          return (
            <Tag key={bi} className={cx("space-y-1 pl-5", ordered ? "list-decimal" : "list-disc marker:text-pencil")}>
              {lines.map((l, li) => (
                <li key={li}>{renderInline(l.replace(/^\s*([-*]|\d+\.)\s+/, ""), cite)}</li>
              ))}
            </Tag>
          );
        }
        if (/^#{1,3}\s/.test(block)) {
          return (
            <p key={bi} className="font-title text-[1.2rem]">
              {renderInline(block.replace(/^#{1,3}\s/, ""), cite)}
            </p>
          );
        }
        return (
          <p key={bi} className="whitespace-pre-line">
            {renderInline(block, cite)}
          </p>
        );
      })}
    </div>
  );
}

// ── Streaming turn state ─────────────────────────────────────────────────────
interface ToolActivity {
  readonly id: string;
  readonly name: string;
  readonly summary: string | null;
}
interface Turn {
  readonly prompt: string;
  readonly text: string;
  readonly tools: ReadonlyArray<ToolActivity>;
  readonly proposed: ReadonlyArray<{ readonly changeId: string; readonly summary: string }>;
  readonly error: string | null;
  readonly running: boolean;
}

function toolLabel(name: string): string {
  const known: Record<string, string> = {
    get_semester: "Reading your semester",
    get_today: "Checking today",
    list_assessments: "Looking at assessments",
    get_course: "Opening the course",
    get_grades: "Calculating grades",
    simulate_grades: "Running the grade simulator",
    search_sources: "Searching your sources",
    get_source: "Reading a source",
    propose_change: "Drafting a change for your Inbox",
  };
  return known[name] ?? name.replace(/[_.]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

function ToolChips({ tools, running }: { readonly tools: ReadonlyArray<ToolActivity | { id: string; name: string; outputSummary?: string | undefined }>; readonly running: boolean }) {
  if (tools.length === 0) return null;
  return (
    <ul className="mb-2 flex flex-wrap gap-1.5">
      {tools.map((t) => {
        const done = "summary" in t ? t.summary !== null || !running : true;
        const summary = "summary" in t ? t.summary : (t.outputSummary ?? null);
        return (
          <li key={t.id} title={summary ?? undefined} className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-canvas px-2.5 py-0.5 text-[0.74rem] text-pencil">
            {done ? <Check size={12} className="text-ok" /> : <Loader2 size={12} className="animate-spin text-hl-ink" />}
            {toolLabel(t.name)}
          </li>
        );
      })}
    </ul>
  );
}

function ProposedBadges({ items }: { readonly items: ReadonlyArray<{ readonly changeId: string; readonly summary?: string }> }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {items.map((p) => (
        <Link
          key={p.changeId}
          to="/inbox"
          search={{ change: p.changeId }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-hl-ink/40 bg-hl/60 px-2.5 py-1 text-[0.8rem] font-semibold text-hl-ink hover:bg-hl"
        >
          <Inbox size={14} /> Review proposed change in Inbox
          {p.summary && <span className="max-w-[16rem] truncate font-normal">· {p.summary}</span>}
        </Link>
      ))}
    </div>
  );
}

function AssistantMessage({ m }: { readonly m: ChatMessage }) {
  return (
    <div>
      <ToolChips tools={m.toolCalls} running={false} />
      <MessageBody content={m.content} verifiedIds={m.verifiedSourceIds} />
      {m.unverifiedClaims && (
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-soft px-3 py-2 text-[0.8rem] text-amber">
          <AlertTriangle size={14} className="mt-0.5 flex-none" />
          Part of this answer couldn't be matched to a source Hayzen checked. Treat unmarked claims as unverified.
        </p>
      )}
      <ProposedBadges items={m.proposedChangeIds.map((changeId) => ({ changeId }))} />
    </div>
  );
}

// ── Starter prompts built from the student's actual semester ─────────────────
function useStarters(): string[] {
  const semester = useSemester();
  const now = useNow();
  return useMemo(() => {
    const out: string[] = [];
    const today = selectToday(semester, now);
    const first = today.urgentAssessments[0] ?? today.upcomingAssessments[0];
    if (first?.course) out.push(`How should I plan my time for ${first.assessment.title} in ${first.course.code}?`);
    for (const course of semester.courses) {
      const items = semester.assessments.filter((a) => a.courseId === course.id);
      const res = evaluateCourseGrades(course, items);
      if (res.summary.complete && res.summary.currentPercent !== null && items.some((a) => a.score === null)) {
        const letter = universityLetterGrade(Math.min(90, res.summary.currentPercent + 5), course.universityId);
        out.push(`What do I need on the rest of ${course.code} to finish with an ${letter}?`);
        break;
      }
    }
    const change = today.pendingChanges[0];
    if (change) out.push(`Why did "${change.entityTitle}" change, and where does it say so?`);
    if (semester.courses.length > 0) out.push("What's due in the next seven days, heaviest first?");
    return out.slice(0, 4);
  }, [semester, now]);
}

export default function AskPage() {
  const { transport, mode } = useHayzen();
  const now = useNow();
  const search = useSearch({ from: "/ask" });
  const navigate = useNavigate({ from: "/ask" });
  const threadId = (search.thread ?? null) as ThreadId | null;
  const starters = useStarters();

  const [threads, setThreads] = useState<ReadonlyArray<ChatThread>>([]);
  const [messages, setMessages] = useState<ReadonlyArray<ChatMessage>>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [draft, setDraft] = useState(search.q ?? "");
  const [providerReady, setProviderReady] = useState<boolean | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  const turnThread = useRef<ThreadId | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const loadThreads = useCallback(() => {
    transport.call("chat.threads.list").then(setThreads, (e) => setLoadError(errorMessage(e)));
  }, [transport]);

  useEffect(() => {
    loadThreads();
    transport.call("ai.providers.list").then(
      (list) => setProviderReady(list.some((p) => p.enabled && (p.hasKey || !p.requiresKey))),
      () => setProviderReady(false),
    );
  }, [transport, loadThreads]);

  useEffect(() => {
    if (!threadId) {
      setMessages([]);
      return;
    }
    if (turn?.running && turnThread.current === threadId) return;
    let alive = true;
    transport.call("chat.thread.get", { threadId }).then(
      (t) => alive && setMessages(t.messages),
      (e) => alive && setLoadError(errorMessage(e)),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId, transport]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, turn?.text.length, turn?.tools.length]);

  useEffect(() => () => cancelRef.current?.(), []);

  const send = (prompt: string) => {
    const text = prompt.trim();
    if (!text || turn?.running) return;
    setDraft("");
    setLoadError(null);
    turnThread.current = threadId;
    setTurn({ prompt: text, text: "", tools: [], proposed: [], error: null, running: true });
    cancelRef.current = transport.stream(
      "chat.send",
      { prompt: text, ...(threadId ? { threadId } : {}) },
      {
        onEvent: (evt) => {
          if (!turnThread.current) {
            turnThread.current = evt.threadId;
            void navigate({ search: { thread: evt.threadId }, replace: true });
          }
          if (evt.type === "done") {
            setMessages((ms) => [
              ...ms,
              {
                id: `local_${Date.now()}` as ChatMessage["id"],
                threadId: evt.threadId,
                role: "user",
                content: text,
                verifiedSourceIds: [],
                unverifiedClaims: false,
                toolCalls: [],
                proposedChangeIds: [],
                createdAt: new Date().toISOString(),
              },
              evt.message,
            ]);
          }
          setTurn((t) => {
            if (!t) return t;
            switch (evt.type) {
              case "text-delta":
                return { ...t, text: t.text + evt.delta };
              case "tool-call":
                return { ...t, tools: [...t.tools, { id: evt.toolCallId, name: evt.name, summary: null }] };
              case "tool-result":
                return { ...t, tools: t.tools.map((x) => (x.id === evt.toolCallId ? { ...x, summary: evt.summary } : x)) };
              case "change-proposed":
                return { ...t, proposed: [...t.proposed, { changeId: evt.changeId, summary: evt.summary }] };
              case "error":
                return { ...t, error: evt.message, running: false };
              case "done":
                return null;
              default:
                return t;
            }
          });
        },
        onEnd: () => {
          cancelRef.current = null;
          setTurn((t) => (t ? { ...t, running: false } : t));
          loadThreads();
          if (turnThread.current) {
            transport.call("chat.thread.get", { threadId: turnThread.current }).then((d) => setMessages(d.messages), () => undefined);
          }
        },
        onError: (err) => {
          cancelRef.current = null;
          setTurn((t) => (t ? { ...t, error: errorMessage(err), running: false } : t));
        },
      },
    );
  };

  const stop = () => {
    cancelRef.current?.();
    cancelRef.current = null;
    if (turnThread.current) void transport.call("chat.cancel", { threadId: turnThread.current }).catch(() => undefined);
    setTurn((t) => (t ? { ...t, running: false, error: t.text ? null : "Stopped." } : t));
  };

  const newChat = () => {
    if (turn?.running) stop();
    setTurn(null);
    setMessages([]);
    void navigate({ search: {} });
    inputRef.current?.focus();
  };

  const empty = messages.length === 0 && !turn;

  return (
    <div className="enter -mb-16 -mt-4 flex h-[calc(100vh-6rem)] min-h-[480px] gap-6">
      {/* Thread list */}
      <aside className="hidden w-[210px] flex-none flex-col lg:flex">
        <button type="button" className="btn btn-paper mb-3 justify-start" onClick={newChat}>
          <MessageSquarePlus size={16} /> New chat
        </button>
        <ul className="-mx-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1">
          {threads.map((t) => (
            <li key={t.id}>
              <Link
                to="/ask"
                search={{ thread: t.id }}
                className={cx("block rounded-lg px-2.5 py-2 text-[0.84rem] transition-colors", t.id === threadId ? "bg-hl text-hl-ink" : "hover:bg-[rgb(117_110_98/0.08)]")}
              >
                <span className="block truncate font-medium">{t.title}</span>
                <span className="nums text-[0.72rem] text-pencil">{relativeTime(t.updatedAt, now)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </aside>

      {/* Conversation */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto pr-1">
          {empty ? (
            <div className="mx-auto max-w-[620px] pt-6">
              <h1 className="page-title">Ask Hayzen</h1>
              <p className="mt-3 text-[0.94rem] text-pencil">
                Answers come from your semester and its sources. Every cited fact links to where it came from, and any edit it suggests waits in your Inbox.
              </p>
              {providerReady === false && (
                <div className="mt-5 rounded-xl border border-dashed border-rule-strong px-4 py-3 text-sm text-pencil">
                  {mode === "offline" ? (
                    "Ask Hayzen needs the desktop app. This window is an offline preview."
                  ) : (
                    <>
                      Connect an AI provider first.{" "}
                      <Link to="/settings" className="font-semibold text-hl-ink underline underline-offset-2">
                        Open Settings
                      </Link>
                    </>
                  )}
                </div>
              )}
              {starters.length > 0 && providerReady !== false && (
                <ul className="mt-6 grid gap-2">
                  {starters.map((s) => (
                    <li key={s}>
                      <button
                        type="button"
                        onClick={() => send(s)}
                        className="w-full rounded-xl border border-rule bg-paper px-4 py-2.5 text-left text-[0.9rem] text-ink-soft transition-colors hover:border-hl-ink hover:text-hl-ink"
                      >
                        {s}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <ol className="mx-auto max-w-[680px] space-y-6 pb-4 pt-2">
              {messages.map((m) => (
                <li key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
                  {m.role === "user" ? (
                    <div className="max-w-[85%] whitespace-pre-line rounded-2xl rounded-br-md bg-ink px-4 py-2.5 text-[0.92rem] text-paper">{m.content}</div>
                  ) : (
                    <AssistantMessage m={m} />
                  )}
                </li>
              ))}
              {turn && (
                <>
                  <li className="flex justify-end">
                    <div className="max-w-[85%] whitespace-pre-line rounded-2xl rounded-br-md bg-ink px-4 py-2.5 text-[0.92rem] text-paper">{turn.prompt}</div>
                  </li>
                  <li aria-live="polite">
                    <ToolChips tools={turn.tools} running={turn.running} />
                    {turn.text ? (
                      <MessageBody content={turn.text} verifiedIds={null} streaming={turn.running} />
                    ) : turn.running ? (
                      <p className="margin-note">thinking…</p>
                    ) : null}
                    {turn.text && turn.running && <p className="mt-2 text-[0.72rem] text-pencil">Citations are checked when the answer finishes.</p>}
                    <ProposedBadges items={turn.proposed} />
                    <InlineError message={turn.error} />
                  </li>
                </>
              )}
            </ol>
          )}
          <InlineError message={loadError} />
        </div>

        <form
          className="mx-auto mt-3 w-full max-w-[680px]"
          onSubmit={(e) => {
            e.preventDefault();
            send(draft);
          }}
        >
          <div className="sheet flex items-end gap-2 p-2 focus-within:border-hl-ink focus-within:shadow-[0_0_0_3px_var(--color-hl)]">
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              maxLength={16000}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send(draft);
                }
              }}
              placeholder="Ask about deadlines, grades, or what changed…"
              aria-label="Message Ask Hayzen"
              className="max-h-40 min-h-[2.4rem] flex-1 resize-none bg-transparent px-2 py-2 text-[0.94rem] outline-none [field-sizing:content] placeholder:text-pencil/80 focus-visible:outline-none"
            />
            {turn?.running ? (
              <button type="button" className="btn btn-paper size-9 p-0" onClick={stop} aria-label="Stop answering">
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button type="submit" className="btn btn-ink size-9 p-0" disabled={!draft.trim()} aria-label="Send">
                <ArrowUp size={17} />
              </button>
            )}
          </div>
          <p className="mt-1.5 flex items-center gap-1 text-[0.7rem] text-pencil">
            <Wrench size={11} /> Hayzen reads your data with tools and can only suggest edits for you to approve.
          </p>
        </form>
      </section>
    </div>
  );
}
