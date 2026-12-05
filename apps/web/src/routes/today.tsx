import type { ClassMeeting, Course, TaskId } from "@hayzen/contracts";
import {
  addCalendarDays,
  clockToMinutes,
  formatClock12h,
  formatDueLabel,
  getLocalParts,
  selectToday,
  type RankedAssessment,
} from "@hayzen/core";
import { Link } from "@tanstack/react-router";
import { ArrowRight, MapPin, Plus, Trash2 } from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { CourseTag, EmptyNote, InlineError, PageHeader, Section, SourceChip, UrgencyTag } from "~/components/bits";
import { cx, formatDay, meetingOccursOn, pct } from "~/lib/format";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useNow, useSemester, useUi } from "~/state/store";

function minutesUntil(clock: string, nowMinutes: number): string {
  const d = clockToMinutes(clock) - nowMinutes;
  if (d <= 0) return "now";
  if (d < 60) return `in ${d} min`;
  const h = Math.floor(d / 60);
  const m = d % 60;
  return m === 0 ? `in ${h} h` : `in ${h} h ${m} min`;
}

function NextClass() {
  const semester = useSemester();
  const now = useNow();
  const { settings } = useHayzen();
  const tz = settings?.timezone ?? "America/Toronto";
  const today = useMemo(() => selectToday(semester, now, tz), [semester, now, tz]);
  const local = getLocalParts(now, tz);
  const courses = new Map(semester.courses.map((c) => [c.id, c]));

  // When today is over (or empty), look ahead for the next meeting this week.
  const later = useMemo(() => {
    if (today.nextClass) return null;
    for (let i = 1; i <= 7; i++) {
      const date = addCalendarDays(local.date, i);
      const first = semester.meetings
        .filter((m) => meetingOccursOn(m, date))
        .sort((a, b) => clockToMinutes(a.startTime) - clockToMinutes(b.startTime))[0];
      if (first) return { meeting: first, date };
    }
    return null;
  }, [today.nextClass, semester.meetings, local.date]);

  if (semester.meetings.length === 0) {
    return (
      <EmptyNote>Your class schedule appears here once Brightspace sync or your timetable adds meetings.</EmptyNote>
    );
  }

  const next = today.nextClass;
  return (
    <div className="sheet relative px-5 pb-4 pt-5">
      <span className="tape -top-2.5 left-6" aria-hidden />
      <p className="eyebrow mb-2">{next ? (next.status === "in_progress" ? "In class now" : "Next class") : "No more classes today"}</p>
      {next ? (
        <MeetingHero meeting={next.meeting} course={next.course} when={next.status === "in_progress" ? `until ${formatClock12h(next.meeting.endTime)}` : minutesUntil(next.meeting.startTime, local.minutesOfDay)} />
      ) : later ? (
        <MeetingHero meeting={later.meeting} course={courses.get(later.meeting.courseId)} when={formatDay(later.date, { weekday: "long" })} />
      ) : (
        <p className="text-sm text-pencil">Nothing scheduled in the next week.</p>
      )}
      {today.todayMeetings.length > 1 && (
        <ul className="mt-4 space-y-1.5 border-t border-rule pt-3">
          {today.todayMeetings.map(({ meeting, course, status }) => (
            <li key={meeting.id} className={cx("flex items-center gap-2 text-[0.84rem]", status === "done" && "text-pencil line-through decoration-rule-strong")}>
              <span className="nums w-[4.6rem] flex-none text-pencil">{formatClock12h(meeting.startTime)}</span>
              <CourseTag course={course} />
              <span className="truncate">{meeting.kind === "Lecture" ? "" : meeting.kind}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MeetingHero({ meeting, course, when }: { readonly meeting: ClassMeeting; readonly course: Course | undefined; readonly when: string }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <CourseTag course={course} />
        {meeting.kind !== "Lecture" && <span className="text-sm font-semibold text-ink-soft">{meeting.kind}</span>}
        <span className="margin-note ml-auto text-[1.25rem] text-hl-ink">{when}</span>
      </div>
      <p className="font-title mt-1.5 text-[1.45rem] leading-tight">{course?.name ?? "Class"}</p>
      <p className="nums mt-1 flex flex-wrap items-center gap-x-3 text-sm text-pencil">
        <span>
          {formatClock12h(meeting.startTime)} – {formatClock12h(meeting.endTime)}
        </span>
        {meeting.location && (
          <span className="inline-flex items-center gap-1">
            <MapPin size={13} /> {meeting.location}
          </span>
        )}
      </p>
    </div>
  );
}

function DeadlineRow({ item }: { readonly item: RankedAssessment }) {
  const now = useNow();
  const { assessment: a, course } = item;
  return (
    <li className="group flex items-center gap-3 py-2.5">
      <div className="w-[5.8rem] flex-none">
        <UrgencyTag urgency={item.urgency} daysUntil={item.daysUntil} />
      </div>
      <div className="min-w-0 flex-1">
        <Link
          to="/courses/$courseId"
          params={{ courseId: a.courseId }}
          className="block truncate font-medium text-ink decoration-hl-ink decoration-2 underline-offset-4 hover:underline"
        >
          {a.title}
        </Link>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8rem] text-pencil">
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
  const doneRecently = semester.tasks.filter(
    (t) => t.done && t.completedAt && now.getTime() - Date.parse(t.completedAt) < 12 * 3600_000,
  );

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
    <li key={id} className="group flex items-center gap-3 py-2">
      <input
        type="checkbox"
        className="check"
        checked={done}
        aria-label={done ? `Mark "${label}" not done` : `Mark "${label}" done`}
        onChange={() => void act(() => mutate("task.toggle", { id, done: !done }))}
      />
      <span className={cx("min-w-0 flex-1 truncate text-[0.92rem]", done && "text-pencil line-through decoration-rule-strong")}>{label}</span>
      {extra}
      <button
        type="button"
        className="btn btn-ghost btn-sm px-1.5 text-pencil opacity-0 transition-opacity focus:opacity-100 group-hover:opacity-100"
        aria-label={`Delete "${label}"`}
        onClick={() => void act(() => mutate("task.delete", { id }))}
      >
        <Trash2 size={14} />
      </button>
    </li>
  );

  return (
    <Section title="Tasks" aside={open.length > 0 ? <span className="nums">{open.length} open</span> : undefined}>
      <ul className="ruled">
        {open.map((t) =>
          row(
            t.id,
            false,
            t.title,
            <span className="flex flex-none items-center gap-2 text-[0.78rem] text-pencil">
              {t.courseId && <CourseTag course={courses.get(t.courseId)} />}
              {t.due && <span className="nums">{formatDueLabel(t.due, now, t.due.tz)}</span>}
            </span>,
          ),
        )}
        {doneRecently.map((t) => row(t.id, true, t.title))}
      </ul>
      <form onSubmit={add} className="mt-2 flex items-center gap-2">
        <Plus size={16} className="ml-0.5 flex-none text-pencil" />
        <input
          className="field h-9 border-dashed bg-transparent"
          placeholder="Add a task and press Enter"
          value={title}
          maxLength={240}
          onChange={(e) => setTitle(e.target.value)}
          aria-label="New task"
        />
      </form>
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
    <Section title="Changes to review" aside={<Link to="/inbox" className="font-semibold text-hl-ink hover:underline">Open Inbox</Link>}>
      <ul className="space-y-2">
        {pending.slice(0, 3).map((c) => (
          <li key={c.id}>
            <Link
              to="/inbox"
              search={{ change: c.id }}
              className="sheet block px-4 py-3 transition-colors hover:border-hl-ink"
            >
              <div className="flex items-center gap-2">
                <CourseTag course={c.courseId ? courses.get(c.courseId) : undefined} />
                <span className="truncate text-[0.86rem] font-semibold">{c.entityTitle}</span>
              </div>
              <p className="nums mt-1.5 flex flex-wrap items-center gap-1.5 text-[0.84rem]">
                <span className="text-pencil line-through decoration-brick/60">{c.oldDisplay}</span>
                <ArrowRight size={13} className="text-pencil" />
                <span className="font-semibold">{c.newDisplay}</span>
              </p>
            </Link>
          </li>
        ))}
      </ul>
      {pending.length > 3 && <p className="mt-2 text-sm text-pencil">and {pending.length - 3} more in Inbox</p>}
    </Section>
  );
}

export default function TodayPage() {
  const semester = useSemester();
  const now = useNow();
  const { settings, mode } = useHayzen();
  const { setConnectOpen } = useUi();
  const tz = settings?.timezone ?? "America/Toronto";
  const snap = useMemo(() => selectToday(semester, now, tz), [semester, now, tz]);
  const local = getLocalParts(now, tz);
  const upcoming = snap.upcomingAssessments.filter((a) => a.urgency === "upcoming").slice(0, 6);
  const undated = snap.upcomingAssessments.filter((a) => a.urgency === "no_date");
  const isEmpty = semester.courses.length === 0;

  return (
    <div className="enter">
      <PageHeader title="Today" note={<span className="nums">{formatDay(local.date, { weekday: "long", month: "long", day: "numeric" })}</span>} />

      {isEmpty ? (
        <EmptyNote
          action={
            mode === "live" ? (
              <button type="button" className="btn btn-ink btn-sm" onClick={() => setConnectOpen(true)}>
                Connect Brightspace
              </button>
            ) : undefined
          }
        >
          Your classes, deadlines and tasks appear here once Brightspace is connected.
        </EmptyNote>
      ) : (
        <div className="grid gap-x-10 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="xl:order-2">
            <div className="mb-8">
              <NextClass />
            </div>
            <PendingChanges />
          </div>
          <div className="min-w-0 xl:order-1">
            <Section title="Due soon">
              {snap.urgentAssessments.length > 0 ? (
                <ul className="ruled">
                  {snap.urgentAssessments.map((item) => (
                    <DeadlineRow key={item.assessment.id} item={item} />
                  ))}
                </ul>
              ) : (
                <p className="text-[0.92rem] text-pencil">Nothing due in the next three days.</p>
              )}
            </Section>
            <Tasks />
            {upcoming.length > 0 && (
              <Section title="Coming up" aside={<Link to="/calendar" className="font-semibold text-hl-ink hover:underline">Calendar</Link>}>
                <ul className="ruled">
                  {upcoming.map((item) => (
                    <DeadlineRow key={item.assessment.id} item={item} />
                  ))}
                </ul>
              </Section>
            )}
            {undated.length > 0 && (
              <p className="text-sm text-pencil">
                <span className="nums">{undated.length}</span> assessment{undated.length === 1 ? " has" : "s have"} no due date yet. You'll find {undated.length === 1 ? "it" : "them"} under each course.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
