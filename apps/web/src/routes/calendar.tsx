import type { Assessment, ClassMeeting, Course, IsoDate } from "@hayzen/contracts";
import {
  addCalendarDays,
  classifyUrgency,
  clockToMinutes,
  dueCalendarDate,
  dueSortKeyMs,
  formatClock12h,
  formatDueLabel,
  getLocalParts,
} from "@hayzen/core";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { CourseTag, EmptyNote, PageHeader, UrgencyTag } from "~/components/bits";
import { COURSE_COLOR, cx, formatDay, meetingOccursOn, WEEK_ORDER, weekdayOf } from "~/lib/format";
import { useHayzen, useNow, useSemester } from "~/state/store";

interface DayPlan {
  readonly date: IsoDate;
  readonly meetings: ReadonlyArray<ClassMeeting>;
  readonly due: ReadonlyArray<Assessment>;
}

function usePlanner(start: IsoDate, days: number): DayPlan[] {
  const semester = useSemester();
  return useMemo(() => {
    const dueByDate = new Map<string, Assessment[]>();
    for (const a of semester.assessments) {
      if (!a.due || a.state === "excused") continue;
      const d = dueCalendarDate(a.due);
      const list = dueByDate.get(d) ?? [];
      list.push(a);
      dueByDate.set(d, list);
    }
    return Array.from({ length: days }, (_, i) => {
      const date = addCalendarDays(start, i);
      return {
        date,
        meetings: semester.meetings
          .filter((m) => meetingOccursOn(m, date))
          .sort((a, b) => clockToMinutes(a.startTime) - clockToMinutes(b.startTime)),
        due: (dueByDate.get(date) ?? []).sort((a, b) => dueSortKeyMs(a.due) - dueSortKeyMs(b.due)),
      };
    });
  }, [semester, start, days]);
}

function isDone(a: Assessment): boolean {
  return a.state === "submitted" || a.state === "graded" || a.score !== null;
}

function Agenda({ start, today, courses }: { readonly start: IsoDate; readonly today: IsoDate; readonly courses: ReadonlyMap<string, Course> }) {
  const plan = usePlanner(start, 14);
  const now = useNow();
  const busy = plan.filter((d) => d.meetings.length > 0 || d.due.length > 0);
  if (busy.length === 0) return <EmptyNote>Nothing scheduled in these two weeks.</EmptyNote>;
  return (
    <ol className="space-y-6">
      {busy.map((day) => (
        <li key={day.date} className="grid gap-x-6 gap-y-2 sm:grid-cols-[8.5rem_minmax(0,1fr)]">
          <div className="sm:pt-2">
            <div className={cx("font-title text-[1.3rem] leading-none", day.date === today && "text-hl-ink")}>
              {day.date === today ? "Today" : formatDay(day.date, { weekday: "long" })}
            </div>
            <div className="nums mt-0.5 text-xs text-pencil">{formatDay(day.date, { month: "short", day: "numeric" })}</div>
          </div>
          <ul className="sheet ruled px-4">
            {day.due.map((a) => {
              const u = classifyUrgency(a, now);
              return (
                <li key={a.id} className={cx("flex items-center gap-3 py-2.5", isDone(a) && "opacity-55")}>
                  <span className="nums w-[4.6rem] flex-none text-[0.82rem] font-semibold">
                    {a.due && !a.due.dateOnly ? formatDueLabel(a.due, now, a.due.tz).split(" · ")[1] : "Due"}
                  </span>
                  <Link to="/courses/$courseId" params={{ courseId: a.courseId }} className="min-w-0 flex-1 truncate font-medium hover:underline">
                    {a.title}
                  </Link>
                  <CourseTag course={courses.get(a.courseId)} />
                  {isDone(a) ? <span className="chip bg-ok-soft text-ok">Done</span> : <UrgencyTag urgency={u.urgency} daysUntil={u.daysUntil} />}
                </li>
              );
            })}
            {day.meetings.map((m) => (
              <li key={m.id} className="flex items-center gap-3 py-2.5 text-[0.88rem]">
                <span className="nums w-[4.6rem] flex-none text-[0.82rem] text-pencil">{formatClock12h(m.startTime)}</span>
                <span className="min-w-0 flex-1 truncate text-ink-soft">
                  {m.kind}
                  {m.location && <span className="text-pencil"> · {m.location}</span>}
                </span>
                <CourseTag course={courses.get(m.courseId)} />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

const HOUR_PX = 46;

function WeekGrid({ start, today, courses }: { readonly start: IsoDate; readonly today: IsoDate; readonly courses: ReadonlyMap<string, Course> }) {
  const plan = usePlanner(start, 7);
  const now = useNow();
  const { settings } = useHayzen();
  const local = getLocalParts(now, settings?.timezone ?? "America/Toronto");
  const allMeetings = plan.flatMap((d) => d.meetings);
  const firstHour = Math.min(8, ...allMeetings.map((m) => Math.floor(clockToMinutes(m.startTime) / 60)));
  const lastHour = Math.max(18, ...allMeetings.map((m) => Math.ceil(clockToMinutes(m.endTime) / 60)));
  const hours = Array.from({ length: lastHour - firstHour }, (_, i) => firstHour + i);
  const hasWeekend = plan.slice(5).some((d) => d.meetings.length > 0 || d.due.length > 0);
  const days = hasWeekend ? plan : plan.slice(0, 5);

  return (
    <div className="sheet overflow-x-auto">
      <div className="min-w-[640px]" style={{ display: "grid", gridTemplateColumns: `3.4rem repeat(${days.length}, minmax(0, 1fr))` }}>
        {/* Header */}
        <div className="border-b border-rule" />
        {days.map((d) => (
          <div key={d.date} className={cx("border-b border-l border-rule px-2 py-2", d.date === today && "bg-hl/40")}>
            <div className={cx("text-[0.8rem] font-semibold", d.date === today ? "text-hl-ink" : "text-ink-soft")}>{weekdayOf(d.date)}</div>
            <div className="nums font-title text-[1.35rem] leading-none">{Number(d.date.slice(8))}</div>
          </div>
        ))}
        {/* Due strip */}
        <div className="eyebrow border-b border-rule px-1.5 py-2 text-[0.6rem]">Due</div>
        {days.map((d) => (
          <div key={d.date} className="min-h-9 space-y-1 border-b border-l border-rule p-1">
            {d.due.map((a) => {
              const course = courses.get(a.courseId);
              const u = classifyUrgency(a, now);
              return (
                <Link
                  key={a.id}
                  to="/courses/$courseId"
                  params={{ courseId: a.courseId }}
                  title={`${course?.code ?? ""} ${a.title} · ${formatDueLabel(a.due, now, a.due?.tz)}`}
                  className={cx(
                    "block truncate rounded-md border-l-[3px] px-1.5 py-0.5 text-[0.72rem] font-medium leading-tight",
                    isDone(a) ? "border-rule-strong bg-oat text-pencil line-through" : (u.urgency === "overdue" || u.urgency === "due_today") ? "border-brick bg-brick-soft text-brick" : u.urgency === "due_soon" ? "border-amber bg-amber-soft text-amber" : "border-pencil bg-canvas text-ink-soft",
                  )}
                >
                  <span className="font-bold">{course?.code}</span> {a.title}
                </Link>
              );
            })}
          </div>
        ))}
        {/* Time gutter */}
        <div className="relative" style={{ height: hours.length * HOUR_PX }}>
          {hours.map((h, i) => (
            <span key={h} className="nums absolute right-1.5 -translate-y-1/2 text-[0.66rem] text-pencil" style={{ top: i * HOUR_PX }}>
              {i === 0 ? "" : `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? "a" : "p"}`}
            </span>
          ))}
        </div>
        {days.map((d) => (
          <div key={d.date} className="relative border-l border-rule" style={{ height: hours.length * HOUR_PX }}>
            {hours.map((h, i) => (
              <div key={h} className="absolute inset-x-0 border-t border-dashed border-rule/80" style={{ top: i * HOUR_PX }} />
            ))}
            {d.meetings.map((m) => {
              const course = courses.get(m.courseId);
              const top = ((clockToMinutes(m.startTime) - firstHour * 60) / 60) * HOUR_PX;
              const height = Math.max(22, ((clockToMinutes(m.endTime) - clockToMinutes(m.startTime)) / 60) * HOUR_PX - 2);
              const color = course ? COURSE_COLOR[course.color] : null;
              return (
                <div
                  key={m.id}
                  className={cx("absolute inset-x-1 overflow-hidden rounded-md border-l-[3px] px-1.5 py-1 text-[0.72rem] leading-tight", color ? `${color.soft} ${color.text}` : "bg-oat")}
                  style={{ top: top + 1, height, borderLeftColor: "currentColor" }}
                  title={`${course?.code ?? ""} ${m.kind} ${formatClock12h(m.startTime)}–${formatClock12h(m.endTime)}${m.location ? ` · ${m.location}` : ""}`}
                >
                  <div className="font-bold">{course?.code}</div>
                  <div className="truncate text-ink-soft">
                    {m.kind !== "Lecture" ? m.kind : ""}
                    {m.location ? `${m.kind !== "Lecture" ? " · " : ""}${m.location}` : ""}
                  </div>
                </div>
              );
            })}
            {d.date === today && local.minutesOfDay >= firstHour * 60 && local.minutesOfDay <= lastHour * 60 && (
              <div className="absolute inset-x-0 z-10 h-0.5 bg-brick" style={{ top: ((local.minutesOfDay - firstHour * 60) / 60) * HOUR_PX }} aria-label="Now">
                <span className="absolute -left-1 -top-[3px] size-2 rounded-full bg-brick" />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function CalendarPage() {
  const semester = useSemester();
  const now = useNow();
  const { settings } = useHayzen();
  const search = useSearch({ from: "/calendar" });
  const navigate = useNavigate({ from: "/calendar" });
  const view = search.view ?? "agenda";
  const today = getLocalParts(now, settings?.timezone ?? "America/Toronto").date;
  const monday = addCalendarDays(today, -WEEK_ORDER.indexOf(weekdayOf(today)));
  const [offset, setOffset] = useState(0);
  const step = view === "week" ? 7 : 14;
  const start = view === "week" ? addCalendarDays(monday, offset * 7) : addCalendarDays(today, offset * 14);
  const end = addCalendarDays(start, step - 1);
  const courses = useMemo(() => new Map<string, Course>(semester.courses.map((c) => [c.id, c])), [semester.courses]);

  const setView = (v: "agenda" | "week") => {
    setOffset(0);
    void navigate({ search: { view: v } });
  };

  return (
    <div className="enter">
      <PageHeader
        title="Calendar"
        note={
          <span className="nums">
            {formatDay(start, { month: "short", day: "numeric" })} – {formatDay(end, { month: "short", day: "numeric", year: "numeric" })}
          </span>
        }
        actions={
          <>
            <div role="tablist" aria-label="Calendar view" className="flex rounded-[10px] border border-rule-strong bg-paper p-0.5">
              {(["agenda", "week"] as const).map((v) => (
                <button
                  key={v}
                  role="tab"
                  type="button"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className={cx("rounded-lg px-3 py-1 text-sm font-semibold capitalize transition-colors", view === v ? "bg-hl text-hl-ink" : "text-pencil hover:text-ink")}
                >
                  {v}
                </button>
              ))}
            </div>
            <div className="flex items-center">
              <button type="button" className="btn btn-ghost btn-sm px-1.5" aria-label="Earlier" onClick={() => setOffset((o) => o - 1)}>
                <ChevronLeft size={17} />
              </button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={offset === 0} onClick={() => setOffset(0)}>
                {view === "week" ? "This week" : "Today"}
              </button>
              <button type="button" className="btn btn-ghost btn-sm px-1.5" aria-label="Later" onClick={() => setOffset((o) => o + 1)}>
                <ChevronRight size={17} />
              </button>
            </div>
          </>
        }
      />
      {semester.courses.length === 0 ? (
        <EmptyNote>Classes and due dates appear here after your first Brightspace sync.</EmptyNote>
      ) : view === "week" ? (
        <WeekGrid start={start} today={today} courses={courses} />
      ) : (
        <Agenda start={start} today={today} courses={courses} />
      )}
    </div>
  );
}
