import type { Change, ChangeField, ChangeId } from "@hayzen/contracts";
import { Bot, Check, GitCompareArrows, RefreshCw, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx, relativeTime } from "~/lib/format";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useNow, useSemester } from "~/state/store";
import { CourseTag, InlineError, SourceChip } from "./bits";

export const FIELD_LABEL: Readonly<Record<ChangeField, string>> = {
  due: "Due date",
  weight: "Weight",
  score: "Score",
  title: "Title",
  state: "Status",
  notes: "Notes",
  new_assessment: "New assessment",
  new_task: "New task",
};

export const PROPOSER: Readonly<Record<Change["proposedBy"], { readonly label: string; readonly icon: ReactNode }>> = {
  brightspace_sync: { label: "Found during sync", icon: <RefreshCw size={12} /> },
  ai_assistant: { label: "Suggested by Hayzen", icon: <Bot size={12} /> },
  reconciler: { label: "Found by comparing sources", icon: <GitCompareArrows size={12} /> },
};

export const STATUS_WORD: Readonly<Record<Change["status"], { readonly word: string; readonly cls: string }>> = {
  pending: { word: "Pending", cls: "bg-accent-soft text-accent-ink" },
  approved: { word: "Approved", cls: "bg-ok-soft text-ok" },
  dismissed: { word: "Dismissed", cls: "bg-surface-2 text-fg-muted" },
  undone: { word: "Undone", cls: "bg-warn-soft text-warn" },
};

export function useChangeAction() {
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

/** Unified-diff style block: `- old` / `+ new`. */
export function DiffBlock({ change, compact }: { readonly change: Change; readonly compact?: boolean | undefined }) {
  const isNew = change.field === "new_assessment" || change.field === "new_task";
  return (
    <div className={cx("overflow-hidden rounded-md border border-line font-mono text-[0.75rem] leading-relaxed", compact && "text-[0.72rem]")}>
      <div className="flex items-center justify-between border-b border-line bg-surface-2 px-2.5 py-1 font-sans text-[0.68rem] text-fg-subtle">
        <span className="font-medium uppercase tracking-[0.05em]">{FIELD_LABEL[change.field]}</span>
      </div>
      {!isNew && (
        <div className="flex gap-2 bg-bad-soft px-2.5 py-1 text-bad">
          <span aria-hidden className="select-none opacity-70">−</span>
          <span className="nums min-w-0 break-words line-through decoration-bad/50">{change.oldDisplay || "—"}</span>
        </div>
      )}
      <div className="flex gap-2 bg-ok-soft px-2.5 py-1 text-ok">
        <span aria-hidden className="select-none opacity-70">+</span>
        <span className="nums min-w-0 break-words font-semibold">{change.newDisplay}</span>
      </div>
    </div>
  );
}

/** A proposed change with its evidence and review actions. */
export function ChangeCard({ change, focused, compact }: { readonly change: Change; readonly focused?: boolean | undefined; readonly compact?: boolean | undefined }) {
  const semester = useSemester();
  const now = useNow();
  const { run, busy, error } = useChangeAction();
  const ref = useRef<HTMLDivElement>(null);
  const course = change.courseId ? semester.courses.find((c) => c.id === change.courseId) : undefined;
  const status = STATUS_WORD[change.status];
  const proposer = PROPOSER[change.proposedBy];

  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focused]);

  return (
    <div ref={ref} className={cx("card overflow-hidden transition-shadow", focused && "shadow-[0_0_0_2px_var(--accent)]")}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3.5 py-2">
        <CourseTag course={course} />
        <span className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium">{change.entityTitle}</span>
        {change.status !== "pending" && <span className={cx("chip", status.cls)}>{status.word}</span>}
        <span className="nums text-[0.68rem] text-fg-subtle">{relativeTime(change.createdAt, now)}</span>
      </div>
      <div className={cx("space-y-2.5 px-3.5", compact ? "py-2.5" : "py-3")}>
        <DiffBlock change={change} compact={compact} />
        <p className="text-[0.8rem] leading-relaxed text-fg-muted">{change.reason}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          {change.sourceIds.length > 0 ? (
            change.sourceIds.map((id) => <SourceChip key={id} sourceId={id} />)
          ) : (
            <span className="text-[0.72rem] text-warn">No source attached. Check before approving.</span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 border-t border-line bg-surface-2/50 px-3.5 py-2">
        <span className="mr-auto flex items-center gap-1.5 text-[0.7rem] text-fg-subtle">
          {proposer.icon} {proposer.label}
        </span>
        {change.status === "pending" ? (
          <>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => void run(change.id, "change.dismiss")}>
              <X size={13} /> Dismiss
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy !== null} onClick={() => void run(change.id, "change.approve")}>
              <Check size={13} /> {busy?.endsWith("approve") ? "Applying…" : "Approve"}
            </button>
          </>
        ) : (change.status === "approved" || change.status === "dismissed") ? (
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => void run(change.id, "change.undo")}>
            <Undo2 size={13} /> Undo
          </button>
        ) : null}
      </div>
      {error && (
        <div className="px-3.5 pb-2.5">
          <InlineError message={error} />
        </div>
      )}
    </div>
  );
}
