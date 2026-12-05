import type { TaskId } from "@hayzen/contracts";
import { formatClock12h, formatDueLabel, getLocalParts, selectToday, type RankedAssessment } from "@hayzen/core";
import { Link } from "@tanstack/react-router";
import { CalendarClock, Clock, Inbox, ListChecks, MapPin, Plus, Sparkles, Timer, Trash2, User } from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { CourseTag, EmptyNote, InlineError, PageHeader, Section, SourceChip, UrgencyTag } from "~/components/bits";
import { Button, buttonVariants } from "~/components/ui/button";
import { DiffBlock } from "~/components/ChangeCard";
import { countdownLabel, cx, durationLabel, formatDay, MEETING_KIND_SHORT, pct } from "~/lib/format";
import { findNextClass, minutesLabel, upcomingExams, type UpcomingExam } from "~/lib/schedule";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useNow, useSemester, useUi } from "~/state/store";

function NextClassCard() {
  const semester = useSemester();
  const now = useNow();
  const { settings } = useHayzen();
  const tz = settings?.timezone ?? "America/Toronto";
  const today = useMemo(() => selectToday(semester, now, tz), [semester, now, tz]);
  const next = useMemo(() => findNextClass(semester, now, tz), [semester, now, tz]);

  if (semester.meetings.length === 0) {
    return <EmptyNote>Your class schedule appears here once your SIS timetable or Brightspace sync adds meetings.</EmptyNote>;
  }

  let eyebrow = "No more classes today";
  let when = "";
  if (next?.status === "in_progress") {
    eyebrow = "In class now";
    when = `until ${formatClock12h(next.meeting.endTime)}`;
  } else if (next?.status === "upcoming") {
    eyebrow = "Next class";
    when = minutesLabel(next.minutesUntil ?? 0);
  } else if (next) {
    eyebrow = "Next class";
    when = formatDay(next.date, { weekday: "long" });
  }

  return (
    <div className="card overflow-hidden">
      <div className="px-4 pb-3.5 pt-3.5">
        <div className="flex items-center gap-2">
          <span className={cx("eyebrow", next?.status === "in_progress" && "!text-brand-ink")}>{eyebrow}</span>
          {when && <span className={cx("chip ml-auto", next?.status === "in_progress" ? "bg-brand-soft text-brand-ink" : "bg-surface-2 text-fg-muted")}>{when}</span>}
        </div>
        {next ? (
          <div className="mt-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <CourseTag course={next.course} code={next.meeting.courseCode} />
              <span className="chip bg-surface-2 font-mono text-fg-muted">{MEETING_KIND_SHORT[next.meeting.kind]}</span>
              {next.meeting.section && <span className="text-[0.7rem] text-fg-subtle">Sec {next.meeting.section}</span>}
            </div>
            <p className="mt-1.5 text-[0.95rem] font-semibold leading-snug">{next.course?.name ?? "Class"}</p>
            <div className="nums mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.75rem] text-fg-muted">
              <span className="inline-flex items-center gap-1">
                <Clock size={12} /> {formatClock12h(next.meeting.startTime)} – {formatClock12h(next.meeting.endTime)}
              </span>
              {next.meeting.location && (
                <span className="inline-flex items-center gap-1 font-medium text-fg">
                  <MapPin size={12} /> {next.meeting.location}
                </span>
              )}
              {next.meeting.instructor && (
                <span className="inline-flex items-center gap-1">
                  <User size={12} /> {next.meeting.instructor}
                </span>
              )}
            </div>
          </div>
        ) : (
          <p className="mt-2 text-[0.8125rem] text-fg-muted">Nothing scheduled in the next week.</p>
        )}
      </div>
      {today.todayMeetings.length > 0 && (
        <ul className="divided border-t border-line">
          {today.todayMeetings.map(({ meeting, course, status }) => (
            <li key={meeting.id} className={cx("flex items-center gap-2.5 px-4 py-1.5 text-[0.75rem]", status === "done" && "opacity-45")}>
              <span className={cx("size-1.5 flex-none rounded-full", status === "in_progress" ? "bg-brand" : status === "done" ? "bg-fg-subtle" : "border border-fg-subtle")} />
              <span className="nums w-[3.9rem] flex-none text-fg-muted">{formatClock12h(meeting.startTime)}</span>
              <CourseTag course={course} code={meeting.courseCode} />
              <span className="font-mono text-[0.65rem] text-fg-subtle">{MEETING_KIND_SHORT[meeting.kind]}</span>
              <span className="ml-auto truncate text-fg-subtle">{meeting.location}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ExamCard({ item, className }: { readonly item: UpcomingExam; readonly className?: string }) {
  const { exam, days, course } = item;
  const soon = days <= 7;
  return (
    <div className={cx("card flex flex-col gap-2 px-3.5 py-3", className)}>
      <div className="flex items-center gap-1.5">
        <CourseTag course={course} code={exam.courseCode} />
        <span className="text-[0.68rem] text-fg-subtle">{exam.examType}</span>
        <span className={cx("chip ml-auto", soon ? "bg-warn-soft text-warn" : "bg-surface-2 text-fg-muted")}>{countdownLabel(days)}</span>
      </div>
      <div>
        <p className="nums text-[0.8125rem] font-semibold">
          {formatDay(exam.date, { weekday: "short", month: "short", day: "numeric" })} · {formatClock12h(exam.startTime)}
        </p>
        <p className="nums text-[0.7rem] text-fg-subtle">
          until {formatClock12h(exam.endTime)}
          {durationLabel(exam.durationMinutes) ? ` · ${durationLabel(exam.durationMinutes)}` : ""}
        </p>
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-line pt-2 text-[0.72rem]">
        {exam.delivery === "online" ? (
          <span className="chip bg-info-soft text-info">Online</span>
        ) : exam.delivery === "tba" ? (
          <span className="chip bg-surface-2 text-fg-muted">Location TBA</span>
        ) : (
          <span className="inline-flex min-w-0 items-center gap-1 font-medium">
            <MapPin size={12} className="flex-none text-fg-subtle" />
            <span className="truncate">{exam.location ?? "Room TBA"}</span>
          </span>
        )}
        {exam.rows && <span className="nums text-fg-muted">Rows {exam.rows}</span>}
      </div>
    </div>
  );
}

function ExamStrip() {
  const semester = useSemester();
  const now = useNow();
  const { settings } = useHayzen();
  const today = getLocalParts(now, settings?.timezone ?? "America/Toronto").date;
  const exams = useMemo(() => upcomingExams(semester, today), [semester, today]);
  if (exams.length === 0) return null;
  return (
    <Section
      title="Upcoming exams"
      icon={<Timer size={13} />}
      aside={
        <Link to="/calendar" className="font-medium text-brand-ink hover:underline">
          Exam schedule
        </Link>
      }
    >
      <div className="-mx-1 flex snap-x gap-2.5 overflow-x-auto px-1 pb-1">
        {exams.slice(0, 6).map((e) => (
          <ExamCard key={e.exam.id} item={e} className="w-[15.5rem] flex-none snap-start" />
        ))}
      </div>
    </Section>
  );
}

function DeadlineRow({ item }: { readonly item: RankedAssessment }) {
  const now = useNow();
  const { assessment: a, course } = item;
  return (
    <li className="flex items-center gap-3 px-3.5 py-2">
      <div className="w-[5.4rem] flex-none">
        <UrgencyTag urgency={item.status} daysUntil={item.daysUntil} />
      </div>
      <div className="min-w-0 flex-1">
        <Link to="/courses/$courseId" params={{ courseId: a.courseId }} className="block truncate text-[0.8125rem] font-medium hover:text-brand-ink">
          {a.title}
        </Link>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.7rem] text-fg-subtle">
          <CourseTag course={course} />
          <span className="nums">{formatDueLabel(a.due, now, a.due?.tz)}</span>
          {a.weight !== null && <span className="nums">· {pct(a.weight)}</span>}
        </div>
      </div>
      {a.sourceIds[0] && <SourceChip sourceId={a.sourceIds[0]} label="Source" className="hidden sm:inline-flex" />}
    </li>
  );
}

function Tasks() {
  const semester = useSemester();
  const { mutate } = useHayzen();
  const now = useNow();
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const courses = new Map(semester.courses.map((c) => [c.id, c]));
  const open = semester.tasks.filter((t) => !t.done);
  const doneRecently = semester.tasks.filter((t) => t.done && t.completedAt && now.getTime() - Date.parse(t.completedAt) < 12 * 3600_000);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    setTitle("");
    void act(() => mutate("task.create", { title: t }));
  };

  const row = (id: TaskId, done: boolean, label: string, extra?: ReactNode) => (
    <li key={id} className="group flex items-center gap-2.5 px-3.5 py-1.5">
      <input
        type="checkbox"
        className="check"
        checked={done}
        aria-label={done ? `Mark "${label}" not done` : `Mark "${label}" done`}
        onChange={() => void act(() => mutate("task.toggle", { id, done: !done }))}
      />
      <span className={cx("min-w-0 flex-1 truncate text-[0.8125rem]", done && "text-fg-subtle line-through")}>{label}</span>
      {extra}
      <button
        type="button"
        className="btn btn-ghost btn-icon size-6 opacity-0 transition-opacity hover:!text-bad focus:opacity-100 group-hover:opacity-100"
        aria-label={`Delete "${label}"`}
        onClick={() => void act(() => mutate("task.delete", { id }))}
      >
        <Trash2 size={13} />
      </button>
    </li>
  );

  return (
    <Section title="Tasks" icon={<ListChecks size={13} />} aside={open.length > 0 ? <span className="nums">{open.length} open</span> : undefined}>
      <div className="card overflow-hidden">
        {(open.length > 0 || doneRecently.length > 0) && (
          <ul className="divided border-b border-line">
            {open.map((t) =>
              row(
                t.id,
                false,
                t.title,
                <span className="flex flex-none items-center gap-2 text-[0.7rem] text-fg-subtle">
                  {t.courseId && <CourseTag course={courses.get(t.courseId)} />}
                  {t.due && <span className="nums">{formatDueLabel(t.due, now, t.due.tz)}</span>}
                </span>,
              ),
            )}
            {doneRecently.map((t) => row(t.id, true, t.title))}
          </ul>
        )}
        <form onSubmit={add} className="flex items-center gap-2 px-3.5">
          <Plus size={14} className="flex-none text-fg-subtle" />
          <input
            className="h-9 min-w-0 flex-1 bg-transparent text-[0.8125rem] outline-none placeholder:text-fg-subtle focus-visible:outline-none"
            placeholder="Add a task and press Enter"
            value={title}
            maxLength={240}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="New task"
          />
        </form>
      </div>
      <InlineError message={error} />
    </Section>
  );
}

function PendingChanges() {
  const semester = useSemester();
  const pending = semester.changes.filter((c) => c.status === "pending");
  const courses = new Map(semester.courses.map((c) => [c.id, c]));
  if (pending.length === 0) return null;
  return (
    <Section
      title="Waiting for your approval"
      icon={<Inbox size={13} />}
      aside={
        <Link to="/inbox" search={{}} className="font-medium text-brand-ink hover:underline">
          Inbox ({pending.length})
        </Link>
      }
    >
      <ul className="space-y-2">
        {pending.slice(0, 3).map((c) => (
          <li key={c.id}>
            <Link to="/inbox" search={{ change: c.id }} className="card block space-y-2 px-3 py-2.5 transition-colors hover:border-line-strong">
              <div className="flex items-center gap-2">
                <CourseTag course={c.courseId ? courses.get(c.courseId) : undefined} />
                <span className="truncate text-[0.78rem] font-medium">{c.entityTitle}</span>
              </div>
              <DiffBlock change={c} compact />
            </Link>
          </li>
        ))}
      </ul>
      {pending.length > 3 && <p className="mt-2 text-[0.75rem] text-fg-subtle">and {pending.length - 3} more in Inbox</p>}
    </Section>
  );
}

export default function TodayPage() {
  const semester = useSemester();
  const now = useNow();
  const { settings, mode } = useHayzen();
  const { setConnectOpen, setAddDialog } = useUi();
  const tz = settings?.timezone ?? "America/Toronto";
  const snap = useMemo(() => selectToday(semester, now, tz), [semester, now, tz]);
  const local = getLocalParts(now, tz);
  const upcoming = snap.upcomingAssessments.filter((a) => a.urgency === "upcoming").slice(0, 6);
  const undated = snap.upcomingAssessments.filter((a) => a.urgency === "no_date");
  const isEmpty = semester.courses.length === 0 && semester.meetings.length === 0 && (semester.exams ?? []).length === 0;

  return (
    <div className="enter">
      <PageHeader
        title="Today"
        note={<span className="nums">{formatDay(local.date, { weekday: "long", month: "long", day: "numeric" })}</span>}
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => setAddDialog("task")}>
              <Plus /> Task
            </Button>
            <Link to="/" search={{ q: "What should I focus on today?", send: true }} className={buttonVariants({ size: "sm" })}>
              <Sparkles /> Plan my day
            </Link>
          </>
        }
      />

      {isEmpty ? (
        <EmptyNote
          action={
            mode === "live" ? (
              <Button size="sm" onClick={() => setConnectOpen(true)}>
                Connect your university
              </Button>
            ) : undefined
          }
        >
          Your classes, exams, deadlines and tasks appear here once your university is connected.
        </EmptyNote>
      ) : (
        <div className="grid gap-x-8 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0">
            <ExamStrip />
            <Section title="Due soon" icon={<Clock size={13} />} aside={<span className="nums">next 3 days</span>}>
              {snap.urgentAssessments.length > 0 ? (
                <ul className="card divided overflow-hidden">
                  {snap.urgentAssessments.map((item) => (
                    <DeadlineRow key={item.assessment.id} item={item} />
                  ))}
                </ul>
              ) : (
                <EmptyNote>Nothing due in the next three days.</EmptyNote>
              )}
            </Section>
            <Tasks />
            {upcoming.length > 0 && (
              <Section
                title="Coming up"
                icon={<CalendarClock size={13} />}
                aside={
                  <Link to="/calendar" className="font-medium text-brand-ink hover:underline">
                    Schedule
                  </Link>
                }
              >
                <ul className="card divided overflow-hidden">
                  {upcoming.map((item) => (
                    <DeadlineRow key={item.assessment.id} item={item} />
                  ))}
                </ul>
              </Section>
            )}
            {undated.length > 0 && (
              <p className="text-[0.75rem] text-fg-subtle">
                <span className="nums">{undated.length}</span> assessment{undated.length === 1 ? " has" : "s have"} no due date yet — see each course.
              </p>
            )}
            {snap.missedAssessments.length > 0 && (
              <p className="mt-1 text-[0.75rem] text-fg-subtle">
                <span className="nums">{snap.missedAssessments.length}</span> past missed assessment{snap.missedAssessments.length === 1 ? "" : "s"} — see each course.
              </p>
            )}
          </div>
          <div className="min-w-0">
            <div className="mb-7">
              <NextClassCard />
            </div>
            <PendingChanges />
          </div>
        </div>
      )}
    </div>
  );
}
