import { classifyUrgency, dueSortKeyMs, evaluateCourseGrades, formatDueLabel, universityLetterGrade } from "@hayzen/core";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { CourseTag, EmptyNote, PageHeader, UrgencyTag } from "~/components/bits";
import { COURSE_COLOR, cx, pct } from "~/lib/format";
import { useNow, useSemester } from "~/state/store";

export default function CoursesPage() {
  const semester = useSemester();
  const now = useNow();

  const cards = useMemo(
    () =>
      semester.courses.map((course) => {
        const items = semester.assessments.filter((a) => a.courseId === course.id);
        const grades = evaluateCourseGrades(course, items);
        const next = items
          .filter((a) => (a.state === "upcoming" || a.state === "missing") && a.due)
          .sort((a, b) => dueSortKeyMs(a.due) - dueSortKeyMs(b.due))[0];
        return { course, grades, next };
      }),
    [semester],
  );

  return (
    <div className="enter">
      <PageHeader title="Courses" note={semester.termLabel || undefined} />
      {cards.length === 0 ? (
        <EmptyNote>Courses appear here after your first Brightspace sync.</EmptyNote>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {cards.map(({ course, grades, next }) => {
            const s = grades.summary;
            const current = s.currentPercent;
            const urgency = next ? classifyUrgency(next, now) : null;
            return (
              <li key={course.id}>
                <Link
                  to="/courses/$courseId"
                  params={{ courseId: course.id }}
                  className="sheet group relative flex h-full flex-col overflow-hidden px-5 pb-4 pt-5 transition-[border-color,transform] duration-150 hover:-translate-y-0.5 hover:border-rule-strong"
                >
                  <span aria-hidden className={cx("absolute inset-y-0 left-0 w-1.5", COURSE_COLOR[course.color].bar)} />
                  <div className="flex items-start justify-between gap-3">
                    <CourseTag course={course} />
                    <div className="text-right">
                      {current === null ? (
                        <span className="text-[0.8rem] text-pencil">No grades yet</span>
                      ) : (
                        <>
                          <span className="nums font-title text-[1.6rem] leading-none">{pct(current)}</span>
                          <span className="nums ml-1.5 text-sm font-semibold text-ink-soft">{universityLetterGrade(current, course.universityId)}</span>
                          <span className="nums block text-[0.72rem] text-pencil">
                            so far · {pct(s.gradedWeight, 0)} graded
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <h2 className="font-title mt-2 text-[1.4rem] leading-tight group-hover:text-hl-ink">{course.name}</h2>
                  {course.instructor && <p className="mt-0.5 text-[0.82rem] text-pencil">{course.instructor}</p>}
                  <div className="mt-auto pt-4">
                    {next && urgency ? (
                      <div className="flex items-center gap-2 border-t border-rule pt-3 text-[0.82rem]">
                        <UrgencyTag urgency={urgency.urgency} daysUntil={urgency.daysUntil} />
                        <span className="min-w-0 flex-1 truncate">{next.title}</span>
                        <span className="nums flex-none text-pencil">{formatDueLabel(next.due, now, next.due?.tz)}</span>
                      </div>
                    ) : (
                      <p className="border-t border-rule pt-3 text-[0.82rem] text-pencil">Nothing dated coming up.</p>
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
