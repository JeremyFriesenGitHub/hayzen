import type { ChatContextItem, ChatMessage, MaterialId, ProviderConfig, SourceId, ThreadId } from "@hayzen/contracts";
import { evaluateCourseGrades, getLocalParts, selectToday, universityLetterGrade } from "@hayzen/core";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  AlertTriangle,
  BookOpenCheck,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  GraduationCap,
  Inbox,
  Loader2,
  MapPin,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
  Timer,
  Wrench,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { InlineError, Stat } from "~/components/bits";
import { Button } from "~/components/ui/button";
import { SendButton, StopButton } from "~/components/chat/ComposerActions";
import { ComposerContextChips, ComposerDropHint, MessageContextChips, useComposerDrop } from "~/components/chat/ComposerContextChips";
import { DictateButton } from "~/components/chat/DictateButton";
import { composerMainSurfaceClassName, ComposerSurface } from "~/components/chat/ComposerSurface";
import { MessageCopyButton } from "~/components/chat/MessageCopyButton";
import { ModelPicker } from "~/components/chat/ModelPicker";
import { PROVIDER_SHORT, useProviders } from "~/components/chat/providers";
import { ChangeCard } from "~/components/ChangeCard";
import { countdownLabel, cx, formatDay, clockLabel } from "~/lib/format";
import { cgpaOf, findNextClass, minutesLabel, upcomingExams } from "~/lib/schedule";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useNow, useSemester, useStudy, useUi } from "~/state/store";

// ═════════════════════════════════════════════════════════════════════════════
// Rendering: small, safe markdown subset + [S:id] citation badges + [M:id:pN] material pills
// ═════════════════════════════════════════════════════════════════════════════
const INLINE = /(\[S:[A-Za-z0-9_.:-]+\]|\[M:[A-Za-z0-9_.-]+:p\d+\]|\*\*[^*]+\*\*|`[^`]+`)/g;
const CITE = /\[S:([A-Za-z0-9_.:-]+)\]/g;
const MATERIAL_CITE = /^\[M:([A-Za-z0-9_.-]+):p(\d+)\]$/;

/** `[M:<materialId>:p<page>]` → a pill that opens that exact page in the Side View. */
function MaterialCitation({ materialId, page }: { readonly materialId: string; readonly page: number }) {
  const { materials, openMaterialTab, sideView } = useStudy();
  const material = materials.find((m) => m.id === materialId);
  const tab = sideView.open ? sideView.tabs.find((t) => t.id === sideView.activeTabId) : undefined;
  const active = tab?.kind === "material" && tab.materialId === materialId && tab.pageNumber === page;
  const name = material?.fileName ?? "Course material";
  return (
    <button
      type="button"
      onClick={() => openMaterialTab(materialId as MaterialId, page)}
      title={`${material?.title ?? name} — page ${page}`}
      aria-label={`Open ${name} at page ${page}`}
      className={cx(
        "mx-0.5 inline-flex h-[1.15rem] max-w-[15rem] cursor-pointer items-center gap-1 rounded-md border px-1.5 align-[0.08em] text-[0.7rem] font-medium leading-none transition-colors",
        active ? "border-primary/50 bg-primary/12 text-primary" : "border-border/80 bg-muted/50 text-foreground/80 hover:border-primary/40 hover:text-primary",
      )}
    >
      <FileText className="size-3 shrink-0" />
      <span className="truncate">{name}</span>
      <span className="shrink-0 tabular-nums text-muted-foreground">p.{page}</span>
    </button>
  );
}

function Citation({ id, index, verified }: { readonly id: string; readonly index: number; readonly verified: boolean | null }) {
  const { openEvidence, evidenceId } = useUi();
  const semester = useSemester();
  const src = semester.sources.find((s) => s.id === id);
  if (verified === false) {
    return (
      <span
        title="This citation didn't match any source Hayzen looked at in this turn, so it was not verified."
        className="nums mx-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded bg-warn-soft px-1 align-[0.12em] text-[0.62rem] font-semibold text-warn line-through"
      >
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
        "nums mx-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded px-1 align-[0.12em] text-[0.62rem] font-semibold transition-colors",
        evidenceId === id ? "bg-brand text-brand-fg" : "bg-brand-soft text-brand-ink hover:bg-brand hover:text-brand-fg",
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
    const material = part.startsWith("[M:") ? MATERIAL_CITE.exec(part) : null;
    if (material?.[1] && material[2]) return <MaterialCitation key={i} materialId={material[1]} page={Math.max(1, Number(material[2]))} />;
    if (part.startsWith("**")) return <strong key={i} className="font-semibold text-fg">{part.slice(2, -2)}</strong>;
    if (part.startsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

function citationOrder(content: string): string[] {
  const ids: string[] = [];
  for (const m of content.matchAll(CITE)) if (m[1] && !ids.includes(m[1])) ids.push(m[1]);
  return ids;
}

function MessageBody({ content, verifiedIds, streaming }: { readonly content: string; readonly verifiedIds: ReadonlyArray<string> | null; readonly streaming?: boolean }) {
  const order = useMemo(() => citationOrder(content), [content]);
  const cite = (id: string) => <Citation id={id} index={order.indexOf(id) + 1} verified={verifiedIds === null ? null : verifiedIds.includes(id)} />;

  // Split out fenced code blocks first so their contents are never parsed as markdown.
  const segments = content.split(/(```[\s\S]*?(?:```|$))/g);
  return (
    <div className={cx("prose-chat space-y-3 text-[0.875rem] leading-[1.65] text-fg/90", streaming && "caret")}>
      {segments.flatMap((seg, si) => {
        if (seg.startsWith("```")) {
          const body = seg.replace(/^```[^\n]*\n?/, "").replace(/```$/, "");
          return [<pre key={`c${si}`}>{body}</pre>];
        }
        return seg
          .split(/\n{2,}/)
          .filter((b) => b.trim().length > 0)
          .map((block, bi) => {
            const key = `${si}-${bi}`;
            const lines = block.split("\n").filter((l) => l.trim().length > 0);
            if (lines.length > 0 && lines.every((l) => /^\s*([-*•]|\d+\.)\s+/.test(l))) {
              const ordered = /^\s*\d+\./.test(lines[0] ?? "");
              const Tag = ordered ? "ol" : "ul";
              return (
                <Tag key={key} className={cx("space-y-1 pl-5", ordered ? "list-decimal marker:text-fg-subtle" : "list-disc marker:text-fg-subtle")}>
                  {lines.map((l, li) => (
                    <li key={li}>{renderInline(l.replace(/^\s*([-*•]|\d+\.)\s+/, ""), cite)}</li>
                  ))}
                </Tag>
              );
            }
            const heading = /^(#{1,4})\s+(.*)$/.exec(block);
            if (heading && !block.includes("\n")) {
              return (
                <p key={key} className="pt-1 text-[0.9rem] font-semibold text-fg">
                  {renderInline(heading[2] ?? "", cite)}
                </p>
              );
            }
            return (
              <p key={key} className="whitespace-pre-line">
                {renderInline(block, cite)}
              </p>
            );
          });
      })}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Tool activity, sources, proposals
// ═════════════════════════════════════════════════════════════════════════════
interface ToolActivity {
  readonly id: string;
  readonly name: string;
  readonly summary: string | null;
}

const TOOL_LABELS: Readonly<Record<string, string>> = {
  get_today: "Checked today",
  search_semester: "Searched semester",
  get_course: "Opened course",
  get_assessment: "Read assessment",
  get_source: "Read source",
  simulate_grade: "Ran grade simulator",
  simulate_cgpa: "Ran CGPA simulator",
  get_class_schedule: "Read class timetable",
  get_exam_schedule: "Read exam schedule",
  get_transcript_and_cgpa: "Read transcript & CGPA",
  get_degree_audit: "Read degree audit",
  find_study_slots: "Found free study slots",
  propose_change: "Drafted Inbox change",
  material_list: "Listed course materials",
  material_outline: "Read material outline",
  material_search: "Searched course materials",
  material_read_pages: "Read material pages",
  annotations_list: "Read your highlights",
  annotation_add_ai_note: "Added AI margin note",
  flashcard_create_batch: "Created flashcards",
  flashcard_due_list: "Checked due flashcards",
  flashcard_review_record: "Recorded flashcard review",
  optimize_study_roi: "Ranked study priorities",
  workload_heatmap: "Mapped workload",
  exam_conflict_check: "Checked exam conflicts",
  compile_study_sheet: "Compiled study sheet",
  draft_professor_email: "Drafted email",
};

function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name.replace(/[_.]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

function ToolActivityRow({ tools, running }: { readonly tools: ReadonlyArray<ToolActivity>; readonly running: boolean }) {
  const [open, setOpen] = useState(false);
  if (tools.length === 0) return null;
  const pending = tools.filter((t) => t.summary === null && running);
  const current = pending.at(-1);
  return (
    <div className="mb-2.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1 text-[0.72rem] text-fg-muted transition-colors hover:border-line-strong hover:text-fg"
      >
        {current ? <Loader2 size={12} className="animate-spin text-brand-ink" /> : <Wrench size={12} className="text-fg-subtle" />}
        {current ? <span className="shimmer-text font-medium">{toolLabel(current.name)}…</span> : <span>Used {tools.length} tool{tools.length === 1 ? "" : "s"}</span>}
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>
      {open && (
        <ul className="enter mt-1.5 space-y-px rounded-md border border-line bg-surface p-1">
          {tools.map((t) => {
            const done = t.summary !== null || !running;
            return (
              <li key={t.id} className="flex items-start gap-2 rounded px-2 py-1 text-[0.72rem]">
                {done ? <Check size={12} className="mt-0.5 flex-none text-ok" /> : <Loader2 size={12} className="mt-0.5 flex-none animate-spin text-brand-ink" />}
                <span className="flex-none font-mono text-fg">{t.name}</span>
                {t.summary && <span className="min-w-0 truncate text-fg-subtle" title={t.summary}>— {t.summary}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function SourcesFooter({ content, verifiedIds }: { readonly content: string; readonly verifiedIds: ReadonlyArray<string> }) {
  const semester = useSemester();
  const { openEvidence } = useUi();
  const ids = citationOrder(content).filter((id) => verifiedIds.includes(id));
  if (ids.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      <span className="flex items-center gap-1 text-[0.68rem] text-fg-subtle">
        <ShieldCheck size={12} className="text-ok" /> Verified sources
      </span>
      {ids.map((id, i) => {
        const src = semester.sources.find((s) => s.id === id);
        return (
          <button
            key={id}
            type="button"
            onClick={() => openEvidence(id as SourceId)}
            className="inline-flex max-w-[16rem] items-center gap-1.5 rounded-md border border-line bg-surface px-1.5 py-0.5 text-[0.7rem] text-fg-muted transition-colors hover:border-brand/50 hover:text-brand-ink"
          >
            <span className="nums font-semibold text-brand-ink">{i + 1}</span>
            <span className="truncate">{src?.title ?? "Source"}</span>
          </button>
        );
      })}
    </div>
  );
}

function ProposalCards({ items }: { readonly items: ReadonlyArray<{ readonly changeId: string; readonly summary?: string }> }) {
  const semester = useSemester();
  if (items.length === 0) return null;
  return (
    <div className="mt-3 space-y-2">
      {items.map((p) => {
        const change = semester.changes.find((c) => c.id === p.changeId);
        if (!change) {
          return (
            <Link
              key={p.changeId}
              to="/inbox"
              search={{ change: p.changeId }}
              className="flex items-center gap-2 rounded-md border border-brand/30 bg-brand-soft px-3 py-2 text-[0.78rem] font-medium text-brand-ink"
            >
              <Inbox size={13} /> Proposed change waiting in Inbox
              {p.summary && <span className="truncate font-normal text-fg-muted">· {p.summary}</span>}
            </Link>
          );
        }
        return <ChangeCard key={p.changeId} change={change} compact />;
      })}
    </div>
  );
}

function AssistantAvatar() {
  return <img src="./icon.png" alt="" width={20} height={20} className="mt-0.5 size-5 flex-none rounded-[5px]" />;
}

function AssistantMessage({ m, providers }: { readonly m: ChatMessage; readonly providers: ReadonlyArray<ProviderConfig> }) {
  const tools: ToolActivity[] = m.toolCalls.map((t) => ({ id: t.id, name: t.name, summary: t.outputSummary ?? "" }));
  const providerLabel = m.providerId ? (PROVIDER_SHORT[m.providerId] ?? providers.find((p) => p.id === m.providerId)?.label) : null;
  return (
    <div className="flex gap-3">
      <AssistantAvatar />
      <div className="min-w-0 flex-1">
        <ToolActivityRow tools={tools} running={false} />
        <MessageBody content={m.content} verifiedIds={m.verifiedSourceIds} />
        {m.unverifiedClaims && (
          <p className="mt-3 flex items-start gap-2 rounded-md border border-warn/25 bg-warn-soft px-3 py-2 text-[0.75rem] text-warn">
            <AlertTriangle size={13} className="mt-0.5 flex-none" />
            Part of this answer couldn't be matched to a source Hayzen checked. Treat unmarked claims as unverified.
          </p>
        )}
        <SourcesFooter content={m.content} verifiedIds={m.verifiedSourceIds} />
        <ProposalCards items={m.proposedChangeIds.map((changeId) => ({ changeId }))} />
        <div className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground">
          <MessageCopyButton text={m.content} label="Copy answer" />
          {(providerLabel || m.model) && (
            <span className="truncate">
              {providerLabel}
              {m.model ? ` · ${m.model}` : ""}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function UserMessage({ content, contextItems = [] }: { readonly content: string; readonly contextItems?: ReadonlyArray<ChatContextItem> }) {
  return (
    <div className="group flex flex-col items-end gap-1">
      <MessageContextChips items={contextItems} className="mb-0.5" />
      <div className="min-w-0 max-w-[80%] whitespace-pre-wrap break-words rounded-2xl bg-message p-3 text-[0.9375rem] leading-relaxed text-message-foreground">
        {content}
      </div>
      <div className="flex items-center opacity-0 transition-opacity duration-200 focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
        <MessageCopyButton text={content} />
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Provider & model selection
// ═════════════════════════════════════════════════════════════════════════════
// ═════════════════════════════════════════════════════════════════════════════
// Empty state: live student context + starters
// ═════════════════════════════════════════════════════════════════════════════
interface Starter {
  readonly icon: ReactNode;
  readonly title: string;
  readonly prompt: string;
}

function useStarters(): Starter[] {
  const semester = useSemester();
  const now = useNow();
  const { settings } = useHayzen();
  const tz = settings?.timezone ?? "America/Toronto";
  return useMemo(() => {
    const out: Starter[] = [];
    const today = selectToday(semester, now, tz);
    const localDate = getLocalParts(now, tz).date;
    const exam = upcomingExams(semester, localDate)[0];
    if (exam) {
      out.push({
        icon: <Timer size={14} />,
        title: `Study plan for ${exam.exam.courseCode}`,
        prompt: `Build me a day-by-day study plan for my ${exam.exam.courseCode} ${exam.exam.examType.toLowerCase()} exam on ${formatDay(exam.exam.date, { weekday: "long", month: "long", day: "numeric" })}, using my free time around classes.`,
      });
    }
    const first = today.urgentAssessments[0] ?? today.upcomingAssessments[0];
    if (first?.course) {
      out.push({ icon: <Clock size={14} />, title: `Plan ${first.assessment.title}`, prompt: `How should I plan my time for ${first.assessment.title} in ${first.course.code}?` });
    }
    for (const course of semester.courses) {
      const items = semester.assessments.filter((a) => a.courseId === course.id);
      const res = evaluateCourseGrades(course, items);
      if (res.summary.complete && res.summary.currentPercent !== null && items.some((a) => a.score === null)) {
        const letter = universityLetterGrade(Math.min(90, res.summary.currentPercent + 5), course.universityId);
        out.push({ icon: <Target size={14} />, title: `What do I need in ${course.code}?`, prompt: `What do I need on the rest of ${course.code} to finish with an ${letter}?` });
        break;
      }
    }
    if (semester.degreeAudit && semester.degreeAudit.requirements.length > 0) {
      out.push({ icon: <GraduationCap size={14} />, title: "What's left for my degree?", prompt: "Using my degree audit, which requirements are still incomplete and which courses should I take next term?" });
    }
    if ((semester.transcript ?? []).length > 0) {
      out.push({ icon: <BookOpenCheck size={14} />, title: "CGPA what-if", prompt: "If I get an A- in every course this term, what will my CGPA be?" });
    }
    const change = today.pendingChanges[0];
    if (change) out.push({ icon: <Inbox size={14} />, title: `Why did ${change.entityTitle} change?`, prompt: `Why did "${change.entityTitle}" change, and where does it say so?` });
    if (semester.meetings.length > 0) out.push({ icon: <CalendarClock size={14} />, title: "Find study blocks this week", prompt: "Find my free study blocks this week around my class timetable." });
    if (semester.courses.length > 0) out.push({ icon: <Sparkles size={14} />, title: "What's due this week?", prompt: "What's due in the next seven days, heaviest first?" });
    return out.slice(0, 6);
  }, [semester, now, tz]);
}

function ContextStrip() {
  const semester = useSemester();
  const now = useNow();
  const { settings } = useHayzen();
  const tz = settings?.timezone ?? "America/Toronto";
  const localDate = getLocalParts(now, tz).date;
  const next = useMemo(() => findNextClass(semester, now, tz), [semester, now, tz]);
  const exam = useMemo(() => upcomingExams(semester, localDate)[0], [semester, localDate]);
  const dueSoon = useMemo(() => selectToday(semester, now, tz).urgentAssessments.length, [semester, now, tz]);
  const cgpa = useMemo(() => cgpaOf(semester), [semester]);

  const nextValue = next ? (next.course?.code ?? "Class") : "—";
  const nextSub = next
    ? next.status === "in_progress"
      ? `Now · until ${clockLabel(next.meeting.endTime)}${next.meeting.location ? ` · ${next.meeting.location}` : ""}`
      : next.status === "upcoming" && next.minutesUntil !== null
        ? `${minutesLabel(next.minutesUntil)} · ${next.meeting.location ?? clockLabel(next.meeting.startTime)}`
        : `${formatDay(next.date, { weekday: "short" })} ${clockLabel(next.meeting.startTime)}${next.meeting.location ? ` · ${next.meeting.location}` : ""}`
    : "No classes this week";

  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-line bg-line sm:grid-cols-4">
      <Link to="/today" className="bg-surface px-3.5 py-3 transition-colors hover:bg-surface-2">
        <Stat label="Next class" icon={<MapPin size={11} />} value={nextValue} sub={nextSub} tone={next?.status === "in_progress" ? "accent" : "default"} />
      </Link>
      <Link to="/calendar" className="bg-surface px-3.5 py-3 transition-colors hover:bg-surface-2">
        <Stat
          label="Next exam"
          icon={<Timer size={11} />}
          value={exam ? `${exam.exam.courseCode} · ${countdownLabel(exam.days)}` : "—"}
          sub={exam ? `${formatDay(exam.exam.date)} ${clockLabel(exam.exam.startTime)}${exam.exam.location ? ` · ${exam.exam.location}` : ""}` : "No exams scheduled"}
          tone={exam && exam.days <= 7 ? "warn" : "default"}
        />
      </Link>
      <Link to="/today" className="bg-surface px-3.5 py-3 transition-colors hover:bg-surface-2">
        <Stat label="Due soon" icon={<Clock size={11} />} value={dueSoon === 0 ? "All clear" : `${dueSoon} item${dueSoon === 1 ? "" : "s"}`} sub="Next 3 days" tone={dueSoon > 0 ? "warn" : "ok"} />
      </Link>
      <Link to="/degree" className="bg-surface px-3.5 py-3 transition-colors hover:bg-surface-2">
        <Stat label="CGPA" icon={<GraduationCap size={11} />} value={cgpa.value === null ? "—" : `${cgpa.value.toFixed(2)} / ${cgpa.scale}`} sub={semester.profile?.academicStanding ?? "From your transcript"} />
      </Link>
    </div>
  );
}

function EmptyState({ onStarter, blocked }: { readonly onStarter: (prompt: string) => void; readonly blocked: ReactNode | null }) {
  const starters = useStarters();
  const semester = useSemester();
  return (
    <div className="enter mx-auto flex w-full max-w-[var(--chat-width)] flex-col px-5 pb-6 pt-[min(12vh,96px)]">
      <img src="./icon.png" alt="" width={36} height={36} className="mb-4 size-9 rounded-[9px]" />
      <h2 className="text-[1.4rem] font-semibold tracking-tight">What can I help you with?</h2>
      <p className="mt-1 text-[0.8125rem] text-fg-muted">
        Answers come from your {semester.termLabel || "semester"} data. Every cited fact links to its source, and any edit lands in your Inbox for approval.
      </p>
      <div className="mt-5">
        <ContextStrip />
      </div>
      {blocked}
      {starters.length > 0 && !blocked && (
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {starters.map((s) => (
            <li key={s.title}>
              <button
                type="button"
                onClick={() => onStarter(s.prompt)}
                className="group flex h-full w-full items-start gap-2.5 rounded-[10px] border border-line bg-surface px-3 py-2.5 text-left transition-colors hover:border-line-strong hover:bg-surface-2"
              >
                <span className="mt-px flex-none text-fg-subtle transition-colors group-hover:text-brand-ink">{s.icon}</span>
                <span className="min-w-0">
                  <span className="block truncate text-[0.8125rem] font-medium">{s.title}</span>
                  <span className="mt-0.5 line-clamp-2 block text-[0.72rem] text-fg-subtle">{s.prompt}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Page
// ═════════════════════════════════════════════════════════════════════════════
interface Turn {
  readonly prompt: string;
  readonly text: string;
  readonly tools: ReadonlyArray<ToolActivity>;
  readonly proposed: ReadonlyArray<{ readonly changeId: string; readonly summary: string }>;
  readonly error: string | null;
  readonly running: boolean;
  readonly contextItems: ReadonlyArray<ChatContextItem>;
}

export default function AssistantPage() {
  const { transport, mode, reloadThreads } = useHayzen();
  const { newChatNonce } = useUi();
  const { composerContext, clearContextItems, composerFocusNonce } = useStudy();
  const drop = useComposerDrop();
  const search = useSearch({ from: "/" });
  const navigate = useNavigate({ from: "/" });
  const threadId = (search.thread ?? null) as ThreadId | null;
  const providerState = useProviders();

  const [messages, setMessages] = useState<ReadonlyArray<ChatMessage>>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [draft, setDraft] = useState(search.send ? "" : (search.q ?? ""));
  const cancelRef = useRef<(() => void) | null>(null);
  const turnThread = useRef<ThreadId | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const autoSent = useRef(false);
  const activeThreadRef = useRef(threadId);
  activeThreadRef.current = threadId;

  const providerReady = providerState.providers === null ? null : providerState.selected !== null;

  useEffect(() => {
    if (!threadId) {
      if (!turn?.running) setMessages([]);
      return;
    }
    if (turn?.running && turnThread.current === threadId) return;
    // Switching away from another thread while it streams: detach its UI turn state so streams never cross-pollinate.
    if (turn && turnThread.current !== threadId) {
      cancelRef.current?.();
      cancelRef.current = null;
      setTurn(null);
      turnThread.current = null;
    }
    let alive = true;
    setLoadError(null);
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
  }, [messages.length, turn?.text.length, turn?.tools.length, turn?.proposed.length]);

  useEffect(() => () => cancelRef.current?.(), []);

  const stop = useCallback(() => {
    cancelRef.current?.();
    cancelRef.current = null;
    if (turnThread.current) void transport.call("chat.cancel", { threadId: turnThread.current }).catch(() => undefined);
    setTurn((t) => (t ? { ...t, running: false, error: t.text ? null : "Stopped." } : t));
  }, [transport]);

  // "New chat" from the sidebar / palette.
  const firstNonce = useRef(newChatNonce);
  useEffect(() => {
    if (newChatNonce === firstNonce.current) return;
    if (turn?.running) stop();
    setTurn(null);
    setMessages([]);
    setDraft("");
    turnThread.current = null;
    inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newChatNonce]);

  const send = useCallback(
    (prompt: string) => {
      const text = prompt.trim();
      if (!text || turn?.running || providerReady === false) return;
      const contextItems = [...composerContext];
      setDraft("");
      clearContextItems();
      setLoadError(null);
      let streamThreadId = threadId;
      turnThread.current = threadId;
      setTurn({ prompt: text, text: "", tools: [], proposed: [], error: null, running: true, contextItems });
      const selected = providerState.selected;
      const overrideModel = selected ? providerState.prefs.models[selected.id] : undefined;
      cancelRef.current = transport.stream(
        "chat.send",
        {
          prompt: text,
          ...(threadId ? { threadId } : {}),
          ...(selected ? { providerId: selected.id } : {}),
          ...(overrideModel ? { model: overrideModel } : {}),
          ...(contextItems.length > 0 ? { contextItems } : {}),
        },
        {
          onEvent: (evt) => {
            if (!streamThreadId) {
              streamThreadId = evt.threadId;
              turnThread.current = evt.threadId;
              activeThreadRef.current = evt.threadId;
              void navigate({ search: { thread: evt.threadId }, replace: true });
            }
            // Ignore late events if the user navigated to a different thread.
            if (activeThreadRef.current !== streamThreadId) return;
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
                  contextItems,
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
            reloadThreads();
            if (streamThreadId && activeThreadRef.current === streamThreadId) {
              setTurn((t) => (t ? { ...t, running: false } : t));
              const expectedId = streamThreadId;
              transport.call("chat.thread.get", { threadId: expectedId }).then(
                (d) => {
                  if (activeThreadRef.current === expectedId) setMessages(d.messages);
                },
                () => undefined,
              );
            }
          },
          onError: (err) => {
            cancelRef.current = null;
            if (!streamThreadId || activeThreadRef.current === streamThreadId) {
              setTurn((t) => (t ? { ...t, error: errorMessage(err), running: false } : t));
            }
          },
        },
      );
    },
    [turn?.running, providerReady, threadId, providerState.selected, providerState.prefs, transport, navigate, reloadThreads, composerContext, clearContextItems],
  );

  // "Attach page to AI" (Side View) and other attach actions ask the composer to take focus.
  const firstFocusNonce = useRef(composerFocusNonce);
  useEffect(() => {
    if (composerFocusNonce === firstFocusNonce.current) return;
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [composerFocusNonce]);

  // "Ask Hayzen: …" from the command palette.
  useEffect(() => {
    if (!search.q) return;
    if (!search.send) {
      setDraft(search.q);
      inputRef.current?.focus();
      return;
    }
    if (autoSent.current || providerReady === null) return;
    autoSent.current = true;
    const q = search.q;
    void navigate({ search: threadId ? { thread: threadId } : {}, replace: true });
    if (providerReady) send(q);
    else setDraft(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.q, search.send, providerReady]);
  useEffect(() => {
    if (!search.send) autoSent.current = false;
  }, [search.send]);

  const empty = messages.length === 0 && !turn;
  const running = turn?.running ?? false;

  const blocked: ReactNode | null =
    providerReady === false ? (
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-dashed border-line-strong px-4 py-3 text-[0.8125rem] text-fg-muted">
        {mode === "offline" ? (
          <span>Chatting needs the Hayzen desktop app. This window is an offline preview — explore the views from the sidebar.</span>
        ) : (
          <>
            <span>Connect an AI provider to start — ChatGPT, Claude Code, Antigravity, Codex, Ollama or any API key.</span>
            <Link to="/settings" hash="ai" className="btn btn-primary btn-sm">
              Set up AI
            </Link>
          </>
        )}
      </div>
    ) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        {empty ? (
          <EmptyState onStarter={send} blocked={blocked} />
        ) : (
          <ol className="mx-auto w-full max-w-(--chat-content-max-width) space-y-6 px-(--workspace-gutter-start) pb-6 pt-6">
            {messages.map((m) => (
              <li key={m.id}>{m.role === "user" ? <UserMessage content={m.content} contextItems={m.contextItems} /> : <AssistantMessage m={m} providers={providerState.providers ?? []} />}</li>
            ))}
            {turn && (
              <>
                <li>
                  <UserMessage content={turn.prompt} contextItems={turn.contextItems} />
                </li>
                <li aria-live="polite" className="flex gap-3">
                  <AssistantAvatar />
                  <div className="min-w-0 flex-1">
                    <ToolActivityRow tools={turn.tools} running={turn.running} />
                    {turn.text ? (
                      <MessageBody content={turn.text} verifiedIds={null} streaming={turn.running} />
                    ) : turn.running && turn.tools.length === 0 ? (
                      <p className="shimmer-text text-[0.8125rem] font-medium">Thinking…</p>
                    ) : null}
                    {turn.text && turn.running && <p className="mt-2 text-[0.68rem] text-fg-subtle">Citations are verified when the answer finishes.</p>}
                    <ProposalCards items={turn.proposed} />
                    <InlineError message={turn.error} />
                    {turn.error && !turn.running && (
                      <div className="mt-2 flex gap-2">
                        <Button size="xs" variant="outline" onClick={() => send(turn.prompt)}>
                          <RotateCcw /> Try again
                        </Button>
                        <Button size="xs" variant="ghost" onClick={() => { setDraft(turn.prompt); inputRef.current?.focus(); }}>
                          <Pencil /> Edit message
                        </Button>
                      </div>
                    )}
                  </div>
                </li>
              </>
            )}
            {loadError && (
              <li>
                <InlineError message={loadError} />
              </li>
            )}
          </ol>
        )}
      </div>

      <div className="flex-none px-(--workspace-gutter-start) pb-3 sm:pb-4">
        <ComposerSurface.Shell {...drop.handlers}>
          {drop.over && <ComposerDropHint full={drop.full} />}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(draft);
            }}
          >
            <ComposerSurface.Host>
              <div data-chat-composer-main-surface="true" className={composerMainSurfaceClassName()}>
                <div className="rounded-2xl">
                  <ComposerContextChips className="-mb-1 px-3 pt-3 sm:px-4" />
                  <div className="px-3 pt-3 sm:px-4">
                    <textarea
                      ref={inputRef}
                      rows={1}
                      value={draft}
                      maxLength={16000}
                      autoFocus
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          send(draft);
                        }
                      }}
                      placeholder={
                        providerReady === false
                          ? "Choose an AI provider below to start…"
                          : composerContext.length > 0
                            ? "Ask about what you attached…"
                            : "Ask about deadlines, exams, grades, your degree…"
                      }
                      aria-label="Message Hayzen"
                      className="block max-h-52 min-h-[calc(2lh)] w-full resize-none bg-transparent text-(length:--font-size-prompt,var(--text-sm)) leading-relaxed text-foreground outline-none [field-sizing:content] placeholder:text-muted-foreground"
                    />
                  </div>
                  <div data-chat-composer-footer="true" className="flex min-w-0 flex-nowrap items-center gap-2 px-2 pb-2">
                    <div className="flex min-w-0 flex-1 items-center gap-0.5">
                      <ModelPicker
                        state={providerState}
                        disabled={running || providerState.providers === null || providerState.offline}
                      />
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {!running && (
                        <DictateButton
                          disabled={providerReady === false || providerState.offline}
                          onTranscript={(spoken) => {
                            setDraft((prev) => (prev.trim() ? `${prev.trimEnd()} ${spoken}` : spoken));
                            inputRef.current?.focus();
                          }}
                        />
                      )}
                      {running ? (
                        <StopButton onStop={stop} />
                      ) : (
                        <SendButton
                          disabled={!draft.trim() || providerReady === false}
                          label={providerReady === false ? "Choose an AI provider first" : "Send"}
                        />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </ComposerSurface.Host>
          </form>
        </ComposerSurface.Shell>
        <p className="mx-auto mt-2 hidden max-w-(--chat-content-max-width) items-center justify-center gap-1 text-center text-xs text-muted-foreground sm:flex">
          <ShieldCheck className="size-3" aria-hidden="true" /> Hayzen reads your data with read-only tools. Any change waits for your approval.
        </p>
      </div>
    </div>
  );
}
