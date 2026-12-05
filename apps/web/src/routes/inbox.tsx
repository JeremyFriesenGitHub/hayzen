import type { Change, ChangeField, ChangeId } from "@hayzen/contracts";
import { useSearch } from "@tanstack/react-router";
import { ArrowRight, Check, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CourseTag, EmptyNote, InlineError, PageHeader, Section, SourceChip } from "~/components/bits";
import { cx, relativeTime } from "~/lib/format";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useNow, useSemester } from "~/state/store";

const FIELD_LABEL: Readonly<Record<ChangeField, string>> = {
  due: "Due date",
  weight: "Weight",
  score: "Score",
  title: "Title",
  state: "Status",
  notes: "Notes",
  new_assessment: "New assessment",
  new_task: "New task",
};

const PROPOSER: Readonly<Record<Change["proposedBy"], string>> = {
  brightspace_sync: "Found during Brightspace sync",
  ai_assistant: "Suggested by Ask Hayzen",
  reconciler: "Found by comparing sources",
};

function useChangeAction() {
  const { mutate } = useHayzen();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (id: ChangeId, action: "change.approve" | "change.dismiss" | "change.undo") => {
    setBusy(`${id}:${action}`);
    setError(null);
    try {
      await mutate(action, { id });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return { run, busy, error };
}

/** One clipped correction slip: old → new, reason, evidence, review action. */
function Slip({ change, focused }: { readonly change: Change; readonly focused: boolean }) {
  const semester = useSemester();
  const now = useNow();
  const { run, busy, error } = useChangeAction();
  const ref = useRef<HTMLLIElement>(null);
  const course = change.courseId ? semester.courses.find((c) => c.id === change.courseId) : undefined;
  const isNew = change.field === "new_assessment" || change.field === "new_task";

  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focused]);

  return (
    <li ref={ref} className={cx("sheet relative px-5 pb-4 pt-5 transition-shadow", focused && "ring-2 ring-hl-ink ring-offset-2 ring-offset-canvas")}>
      {/* paper clip */}
      <svg aria-hidden viewBox="0 0 16 40" className="absolute -top-3 left-5 h-9 w-4 text-pencil/70 [html[data-calm=true]_&]:hidden" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M11 13V31a3 3 0 0 1-6 0V8a4.5 4.5 0 0 1 9 0v21" />
      </svg>
      <div className="flex flex-wrap items-center gap-2">
        <CourseTag course={course} />
        <span className="font-semibold">{change.entityTitle}</span>
        <span className="nums ml-auto text-xs text-pencil">{relativeTime(change.createdAt, now)}</span>
      </div>

      <div className="mt-3 rounded-lg bg-canvas/70 px-3.5 py-2.5">
        <p className="eyebrow mb-1">{FIELD_LABEL[change.field]}</p>
        {isNew ? (
          <p className="nums font-semibold">{change.newDisplay}</p>
        ) : (
          <p className="nums flex flex-wrap items-center gap-2 text-[1rem]">
            <span className="text-pencil line-through decoration-brick/70 decoration-2">{change.oldDisplay || "—"}</span>
            <ArrowRight size={15} className="text-pencil" />
            <span className="font-semibold">{change.newDisplay}</span>
          </p>
        )}
      </div>

      <p className="mt-3 text-[0.9rem] leading-relaxed text-ink-soft">{change.reason}</p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {change.sourceIds.length > 0 ? (
          change.sourceIds.map((id) => <SourceChip key={id} sourceId={id} />)
        ) : (
          <span className="text-xs text-amber">No source attached. Check before approving.</span>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-dashed border-rule-strong pt-3">
        <span className="margin-note mr-auto text-[1.05rem]">{PROPOSER[change.proposedBy]}</span>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => void run(change.id, "change.dismiss")}>
          <X size={14} /> Dismiss
        </button>
        <button type="button" className="btn btn-ink btn-sm" disabled={busy !== null} onClick={() => void run(change.id, "change.approve")}>
          <Check size={14} /> {busy?.endsWith("approve") ? "Applying…" : "Approve"}
        </button>
      </div>
      <InlineError message={error} />
    </li>
  );
}

const STATUS_WORD: Readonly<Record<Change["status"], { readonly word: string; readonly cls: string }>> = {
  pending: { word: "Pending", cls: "bg-hl text-hl-ink" },
  approved: { word: "Approved", cls: "bg-ok-soft text-ok" },
  dismissed: { word: "Dismissed", cls: "bg-oat text-pencil" },
  undone: { word: "Undone", cls: "bg-amber-soft text-amber" },
};

function History({ changes }: { readonly changes: ReadonlyArray<Change> }) {
  const semester = useSemester();
  const now = useNow();
  const { run, busy, error } = useChangeAction();
  if (changes.length === 0) return null;
  return (
    <Section title="History">
      <ul className="sheet ruled px-4">
        {changes.map((c) => {
          const course = c.courseId ? semester.courses.find((x) => x.id === c.courseId) : undefined;
          const s = STATUS_WORD[c.status];
          return (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-[0.88rem]">
              <span className={cx("chip w-[5.5rem] justify-center", s.cls)}>{s.word}</span>
              <CourseTag course={course} />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">{c.entityTitle}</span>
                <span className="nums text-pencil">
                  {" "}
                  · {FIELD_LABEL[c.field].toLowerCase()} {c.oldDisplay ? `${c.oldDisplay} → ` : ""}
                  {c.newDisplay}
                </span>
              </span>
              <span className="nums text-xs text-pencil">{relativeTime(c.resolvedAt ?? c.createdAt, now)}</span>
              {(c.status === "approved" || c.status === "dismissed") && (
                <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => void run(c.id, "change.undo")}>
                  <Undo2 size={14} /> Undo
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <InlineError message={error} />
    </Section>
  );
}

export default function InboxPage() {
  const semester = useSemester();
  const { change: focus } = useSearch({ from: "/inbox" });
  const pending = semester.changes.filter((c) => c.status === "pending").sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const resolved = semester.changes
    .filter((c) => c.status !== "pending")
    .sort((a, b) => Date.parse(b.resolvedAt ?? b.createdAt) - Date.parse(a.resolvedAt ?? a.createdAt))
    .slice(0, 40);

  return (
    <div className="enter">
      <PageHeader
        title="Inbox"
        note={pending.length > 0 ? "Nothing changes in your semester until you approve it." : undefined}
      />
      {pending.length === 0 ? (
        <div className="mb-8">
          <EmptyNote>No changes to review. When Brightspace or Ask Hayzen finds something different, it lands here first.</EmptyNote>
        </div>
      ) : (
        <ul className="mb-10 grid max-w-[720px] gap-6">
          {pending.map((c) => (
            <Slip key={c.id} change={c} focused={c.id === focus} />
          ))}
        </ul>
      )}
      <History changes={resolved} />
    </div>
  );
}
