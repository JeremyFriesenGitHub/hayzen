import type { Assessment, Change, ClassMeeting, Course, SemesterView, Task } from "@hayzen/contracts";
import {
  clockToMinutes,
  DEFAULT_TIMEZONE,
  diffCalendarDays,
  dueCalendarDate,
  dueSortKeyMs,
  getLocalParts,
} from "./time.js";

export type UrgencyLevel = "overdue" | "due_today" | "due_soon" | "upcoming" | "no_date";

export interface RankedAssessment {
  readonly assessment: Assessment;
  readonly course: Course | undefined;
  readonly urgency: UrgencyLevel;
  readonly daysUntil: number | null;
}

export interface TodayMeeting {
  readonly meeting: ClassMeeting;
  readonly course: Course | undefined;
  readonly status: "upcoming" | "in_progress" | "done";
}

export interface TodaySnapshot {
  readonly localDate: string;
  readonly weekday: string;
  readonly nextClass: TodayMeeting | null;
  readonly todayMeetings: ReadonlyArray<TodayMeeting>;
  readonly urgentAssessments: ReadonlyArray<RankedAssessment>;
  readonly upcomingAssessments: ReadonlyArray<RankedAssessment>;
  readonly pendingChanges: ReadonlyArray<Change>;
  readonly openTasks: ReadonlyArray<Task>;
}

export function classifyUrgency(
  assessment: Assessment,
  now: Date,
  tz = DEFAULT_TIMEZONE,
): { readonly urgency: UrgencyLevel; readonly daysUntil: number | null } {
  if (!assessment.due) return { urgency: "no_date", daysUntil: null };
  const localNow = getLocalParts(now, assessment.due.tz || tz);
  const dueDate = dueCalendarDate(assessment.due);
  const days = diffCalendarDays(localNow.date, dueDate);

  if (days < 0) return { urgency: "overdue", daysUntil: days };
  if (days === 0) {
    if (!assessment.due.dateOnly && assessment.due.instant) {
      const dueMs = Date.parse(assessment.due.instant);
      if (Number.isFinite(dueMs) && dueMs < now.getTime()) {
        return { urgency: "overdue", daysUntil: 0 };
      }
    }
    return { urgency: "due_today", daysUntil: 0 };
  }
  if (days <= 3) return { urgency: "due_soon", daysUntil: days };
  return { urgency: "upcoming", daysUntil: days };
}

/**
 * Deterministic selector for the Today screen (J1: "readable in two minutes").
 * Shared by Web UI, AI context tools, and MCP so every surface agrees.
 */
export function selectToday(
  semester: SemesterView,
  now: Date = new Date(),
  tz = DEFAULT_TIMEZONE,
): TodaySnapshot {
  const local = getLocalParts(now, tz);
  const coursesById = new Map(semester.courses.map((c) => [c.id, c]));

  const todayMeetings: TodayMeeting[] = semester.meetings
    .filter((m) => m.day === local.weekday)
    .sort((a, b) => clockToMinutes(a.startTime) - clockToMinutes(b.startTime))
    .map((meeting) => {
      const start = clockToMinutes(meeting.startTime);
      const end = clockToMinutes(meeting.endTime);
      const status =
        local.minutesOfDay >= end
          ? "done"
          : local.minutesOfDay >= start
            ? "in_progress"
            : "upcoming";
      return { meeting, course: coursesById.get(meeting.courseId), status };
    });

  const nextClass =
    todayMeetings.find((m) => m.status === "in_progress") ??
    todayMeetings.find((m) => m.status === "upcoming") ??
    null;

  const activeAssessments = semester.assessments
    .filter((a) => a.state === "upcoming" || a.state === "missing")
    .map((assessment) => {
      const { urgency, daysUntil } = classifyUrgency(assessment, now, tz);
      return {
        assessment,
        course: coursesById.get(assessment.courseId),
        urgency,
        daysUntil,
      };
    })
    .sort((a, b) => dueSortKeyMs(a.assessment.due) - dueSortKeyMs(b.assessment.due));

  const urgentAssessments = activeAssessments.filter(
    (item) =>
      item.urgency === "overdue" || item.urgency === "due_today" || item.urgency === "due_soon",
  );
  const upcomingAssessments = activeAssessments.filter(
    (item) => item.urgency === "upcoming" || item.urgency === "no_date",
  );

  const pendingChanges = semester.changes
    .filter((c) => c.status === "pending")
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const openTasks = semester.tasks
    .filter((t) => !t.done)
    .sort((a, b) => dueSortKeyMs(a.due) - dueSortKeyMs(b.due));

  return {
    localDate: local.date,
    weekday: local.weekday,
    nextClass,
    todayMeetings,
    urgentAssessments,
    upcomingAssessments,
    pendingChanges,
    openTasks,
  };
}
