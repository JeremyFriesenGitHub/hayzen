import { classifyUrgency, dueSortKeyMs, evaluateCourseGrades, formatClock12h, formatDueLabel, getLocalParts, universityLetterGrade } from "@hayzen/core";
import { Link } from "@tanstack/react-router";
import { MapPin, Plus, Timer } from "lucide-react";
import { useMemo } from "react";
import { CourseTag, EmptyNote, PageHeader, Progress, UrgencyTag } from "~/components/bits";
import { Button } from "~/components/ui/button";
import { COURSE_COLOR, countdownLabel, cx, daysBetween, formatDay, MEETING_KIND_SHORT, pct, WEEK_ORDER } from "~/lib/format";
import { examCourse } from "~/lib/schedule";
import { courseContextItem, setDragContext } from "~/lib/studyContext";
import { useHayzen, useNow, useSemester, useUi } from "~/state/store";

export default function CoursesPage() {
  const semester = useSemester();
  const now = useNow();
  const { settings } = useHayzen();
  const { setAddDialog, setConnectOpen } = useUi();
  const today = getLocalParts(now, settings?.timezone ?? "America/Toronto").date;

  const cards = useMemo(
    () =>
      semester.courses.map((course) => {
        const items = semester.assessments.filter((a) => a.courseId === course.id);
        const grades = evaluateCourseGrades(course, items);
        const next = items
          .filter(
            (a) =>
              a.score === null &&
              (a.state === "upcoming" || a.state === "missing") &&
              Boolean(a.due) &&
              !classifyUrgency(a, now).missed,
          )
          .sort((a, b) => dueSortKeyMs(a.due) - dueSortKeyMs(b.due))[0];
        const exam = (semester.exams ?? [])
          .filter((e) => e.date >= today && examCourse(semester, e)?.id === course.id)
          .sort((a, b) => a.date.localeCompare(b.date))[0];
        const meetings = semester.meetings
          .filter((m) => m.courseId === course.id)
          .sort((a, b) => WEEK_ORDER.indexOf(a.day) - WEEK_ORDER.indexOf(b.day) || a.startTime.localeCompare(b.startTime));
        return { course, grades, next, exam, meetings, count: items.length };
      }),
    [semester, today, now],
  );

  return (
    <div className="enter">
      <PageHeader
        title="Courses & Grades"
        note={semester.termLabel || undefined}
        actions={
          semester.courses.length > 0 ? (
            <Button size="sm" variant="outline" onClick={() => setAddDialog("assessment")}>
              <Plus /> Assessment
            </Button>
          ) : undefined
        }
      />
      {cards.length === 0 ? (
        <EmptyNote
          action={
            <Button size="sm" onClick={() => setConnectOpen(true)}>
              Connect your university
            </Button>
          }
        >
          Courses appear here after your first sync.
        </EmptyNote>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {cards.map(({ course, grades, next, exam, meetings, count }) => {
            const s = grades.summary;
            const current = s.currentPercent;
            const urgency = next ? classifyUrgency(next, now) : null;
            const days = Array.from(new Set(meetings.map((m) => m.day)));
            return (
              <li key={course.id}>
                <Link
                  to="/courses/$courseId"
                  params={{ courseId: course.id }}
                  draggable
                  onDragStart={(e) => setDragContext(e, courseContextItem(course))}
                  title={`Open ${course.code} · drag onto the composer to ask about it`}
                  className="card group relative flex h-full flex-col overflow-hidden transition-colors hover:border-line-strong hover:bg-surface-2/40"
                >
                  <span aria-hidden className={cx("absolute inset-y-0 left-0 w-[3px]", COURSE_COLOR[course.color].bar)} />
                  <div className="flex items-start gap-3 px-4 pb-3 pt-3.5">
                    <div className="min-w-0 flex-1">
                      <CourseTag course={course} />
                      <h2 className="mt-1.5 truncate text-[0.9rem] font-semibold group-hover:text-brand-ink">{course.name}</h2>
                      <p className="mt-0.5 truncate text-[0.72rem] text-fg-subtle">
                        {course.instructor ?? "Instructor not listed"}
                        {days.length > 0 && (
                          <span className="font-mono">
                            {" "}
                            · {days.join("/")} {meetings[0] ? formatClock12h(meetings[0].startTime) : ""}
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex-none text-right">
                      {current === null ? (
                        <span className="text-[0.72rem] text-fg-subtle">No grades yet</span>
                      ) : (
                        <>
                          <div className="nums text-[1.15rem] font-semibold leading-none">
                            {pct(current)} <span className="text-[0.8rem] text-fg-muted">{universityLetterGrade(current, course.universityId)}</span>
                          </div>
                          <div className="nums mt-1 text-[0.65rem] text-fg-subtle">{pct(s.gradedWeight, 0)} graded</div>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="px-4">
                    <Progress value={s.gradedWeight / 100} tone="accent" className="h-1" />
                  </div>
                  <div className="mt-auto space-y-1.5 px-4 pb-3 pt-3 text-[0.75rem]">
                    {next && urgency ? (
                      <div className="flex items-center gap-2">
                        <UrgencyTag urgency={urgency.status} daysUntil={urgency.daysUntil} />
                        <span className="min-w-0 flex-1 truncate">{next.title}</span>
                        <span className="nums flex-none text-fg-subtle">{formatDueLabel(next.due, now, next.due?.tz)}</span>
                      </div>
                    ) : (
                      <p className="text-fg-subtle">{count === 0 ? "No assessments yet." : "Nothing dated coming up."}</p>
                    )}
                    {exam && (
                      <div className="flex items-center gap-2 text-fg-muted">
                        <span className="chip bg-warn-soft text-warn">
                          <Timer size={10} /> {countdownLabel(daysBetween(today, exam.date))}
                        </span>
                        <span className="nums truncate">
                          {exam.examType} · {formatDay(exam.date)} {formatClock12h(exam.startTime)}
                        </span>
                        {exam.location && (
                          <span className="ml-auto inline-flex flex-none items-center gap-1 text-fg-subtle">
                            <MapPin size={11} /> {exam.location}
                          </span>
                        )}
                      </div>
                    )}
                    {meetings.length > 0 && !exam && (
                      <div className="flex flex-wrap gap-1">
                        {Array.from(new Set(meetings.map((m) => m.kind))).map((k) => (
                          <span key={k} className="chip bg-surface-2 font-mono text-fg-subtle">
                            {MEETING_KIND_SHORT[k]}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
