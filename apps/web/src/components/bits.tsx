import type { Course, SourceId, SourceAuthority } from "@hayzen/contracts";
import type { UrgencyLevel } from "@hayzen/core";
import { FileText } from "lucide-react";
import type { ReactNode } from "react";
import { COURSE_COLOR, cx, TONE_CLASS, urgencyLabel } from "~/lib/format";
import { useHayzen, useUi } from "~/state/store";

/** Course colour is never shown without the course code. */
export function CourseTag({ course, className }: { readonly course: Course | undefined; readonly className?: string }) {
  if (!course) return null;
  return (
    <span className={cx("chip", COURSE_COLOR[course.color].chip, className)}>
      <span aria-hidden className={cx("size-1.5 rounded-full", COURSE_COLOR[course.color].bar)} />
      {course.code}
    </span>
  );
}

export function UrgencyTag({ urgency, daysUntil }: { readonly urgency: UrgencyLevel; readonly daysUntil: number | null }) {
  const { word, tone } = urgencyLabel(urgency, daysUntil);
  return <span className={cx("chip", TONE_CLASS[tone])}>{word}</span>;
}

const AUTHORITY: Readonly<Record<SourceAuthority, { readonly label: string; readonly cls: string }>> = {
  official: { label: "Official", cls: "bg-ok-soft text-ok" },
  historical: { label: "Historical", cls: "bg-amber-soft text-amber" },
  community: { label: "Community", cls: "bg-oat text-pencil" },
};

export function AuthorityBadge({ authority }: { readonly authority: SourceAuthority }) {
  const a = AUTHORITY[authority];
  return <span className={cx("chip", a.cls)}>{a.label}</span>;
}

/** Clickable evidence pill — opens the archived quote in the right margin. */
export function SourceChip({ sourceId, label, className }: { readonly sourceId: SourceId; readonly label?: string; readonly className?: string }) {
  const { semester } = useHayzen();
  const { openEvidence, evidenceId } = useUi();
  const source = semester?.sources.find((s) => s.id === sourceId);
  const text = label ?? source?.title ?? "View source";
  const active = evidenceId === sourceId;
  return (
    <button
      type="button"
      onClick={() => openEvidence(sourceId)}
      aria-pressed={active}
      title={source?.location ?? "Open source"}
      className={cx(
        "inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-0.5 text-[0.78rem] font-medium transition-colors",
        active ? "border-hl-ink bg-hl text-hl-ink" : "border-rule-strong bg-paper text-ink-soft hover:border-hl-ink hover:text-hl-ink",
        className,
      )}
    >
      <FileText size={13} className="flex-none" />
      <span className="truncate">{text}</span>
    </button>
  );
}

export function PageHeader(props: { readonly title: string; readonly note?: ReactNode; readonly actions?: ReactNode; readonly children?: ReactNode }) {
  return (
    <header className="mb-7 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="page-title text-ink">{props.title}</h1>
        {props.note && <div className="mt-2 text-[0.92rem] text-pencil">{props.note}</div>}
        {props.children}
      </div>
      {props.actions && <div className="flex flex-wrap items-center gap-2">{props.actions}</div>}
    </header>
  );
}

export function Section(props: { readonly title: string; readonly aside?: ReactNode; readonly children: ReactNode; readonly className?: string }) {
  return (
    <section className={cx("mb-8", props.className)}>
      <div className="mb-2.5 flex items-baseline justify-between gap-4">
        <h2 className="font-title text-[1.45rem] leading-none text-ink">{props.title}</h2>
        {props.aside && <div className="text-sm text-pencil">{props.aside}</div>}
      </div>
      {props.children}
    </section>
  );
}

/** Rule 6: an empty state says what will appear and how to get it. */
export function EmptyNote(props: { readonly children: ReactNode; readonly action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-rule-strong px-4 py-3.5 text-sm text-pencil">
      <span>{props.children}</span>
      {props.action}
    </div>
  );
}

export function InlineError({ message }: { readonly message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="mt-2 rounded-lg bg-brick-soft px-3 py-2 text-[0.82rem] text-brick">
      {message}
    </p>
  );
}
