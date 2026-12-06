import type {
  Assessment,
  AssessmentState,
  Change,
  ClassMeeting,
  Course,
  DueAt,
  SemesterView,
  Task,
} from "@hayzen/contracts";
import {
  clockToMinutes,
  DEFAULT_TIMEZONE,
  diffCalendarDays,
  dueCalendarDate,
  dueSortKeyMs,
  getLocalParts,
} from "./time.js";

export type UrgencyLevel = "overdue" | "due_today" | "due_soon" | "upcoming" | "no_date";
export type AssessmentUrgencyStatus = UrgencyLevel | "missed";

/**
 * Default late-submission grace window (calendar days past due) when an LMS item has no explicit
 * `closesAt` / `submittable` metadata. Items older than this with no submission are classified as
 * `missed` rather than actionable `overdue`.
 */
export const DEFAULT_LATE_SUBMISSION_WINDOW_DAYS = 14;

export interface UrgencyClassification {
  readonly urgency: UrgencyLevel;
  /** Full assessment urgency status, including `"missed"` for past-due non-submittable work. */
  readonly status: AssessmentUrgencyStatus;
  /** True when the assessment is past due and no longer submittable (never surfaced as urgent). */
  readonly missed: boolean;
  readonly daysUntil: number | null;
}

export interface RankedAssessment {
  readonly assessment: Assessment;
  readonly course: Course | undefined;
  readonly urgency: UrgencyLevel;
  readonly status: AssessmentUrgencyStatus;
  readonly missed: boolean;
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
  /** Past-due assessments that can no longer be submitted (shown quietly, never urgent). */
  readonly missedAssessments: ReadonlyArray<RankedAssessment>;
  readonly pendingChanges: ReadonlyArray<Change>;
  readonly openTasks: ReadonlyArray<Task>;
}

/** True if `due` is strictly in the past relative to `now` in the assessment's timezone. */
export function isDueAtInPast(due: DueAt, now: Date, tz = DEFAULT_TIMEZONE): boolean {
  if (!due.dateOnly && due.instant) {
    const ms = Date.parse(due.instant);
    if (Number.isFinite(ms)) return ms < now.getTime();
  }
  const localNow = getLocalParts(now, due.tz || tz);
  const targetDate = dueCalendarDate(due);
  const days = diffCalendarDays(localNow.date, targetDate);
  return days < 0;
}

/**
 * True when an unsubmitted/ungraded assessment is permanently missed rather than actionable overdue:
 * - Already marked `state === "missed"`, OR
 * - Past its due date AND:
 *   - Explicitly marked non-submittable (`submittable === false`), OR
 *   - Past its hard close time (`closesAt`), OR
 *   - Far past due (> `lateWindowDays`, default 14d) with no open `closesAt` window and `submittable !== true`.
 */
export function isAssessmentMissed(
  assessment: Assessment,
  now: Date,
  tz = DEFAULT_TIMEZONE,
  lateWindowDays = DEFAULT_LATE_SUBMISSION_WINDOW_DAYS,
): boolean {
  if (assessment.state === "missed") return true;
  if (
    assessment.state === "graded" ||
    assessment.state === "submitted" ||
    assessment.state === "excused" ||
    assessment.score !== null
  ) {
    return false;
  }

  if (!assessment.due) {
    if (assessment.submittable === false) return true;
    if (assessment.closesAt && isDueAtInPast(assessment.closesAt, now, tz)) return true;
    return false;
  }

  if (!isDueAtInPast(assessment.due, now, tz)) return false;

  if (assessment.submittable === false) return true;
  if (assessment.closesAt) {
    return isDueAtInPast(assessment.closesAt, now, tz);
  }
  if (assessment.submittable === true) return false;

  const localNow = getLocalParts(now, assessment.due.tz || tz);
  const dueDate = dueCalendarDate(assessment.due);
  const daysPast = -diffCalendarDays(localNow.date, dueDate);
  return daysPast > lateWindowDays;
}

/** Resolve the effective state of an assessment at `now` (promoting expired past-due items to `"missed"`). */
export function resolveEffectiveAssessmentState(
  assessment: Assessment,
  now: Date,
  tz = DEFAULT_TIMEZONE,
  lateWindowDays = DEFAULT_LATE_SUBMISSION_WINDOW_DAYS,
): AssessmentState {
  if (isAssessmentMissed(assessment, now, tz, lateWindowDays)) return "missed";
  return assessment.state;
}

export function classifyUrgency(
  assessment: Assessment,
  now: Date,
  tz = DEFAULT_TIMEZONE,
  lateWindowDays = DEFAULT_LATE_SUBMISSION_WINDOW_DAYS,
): UrgencyClassification {
  if (!assessment.due) {
    const missed = isAssessmentMissed(assessment, now, tz, lateWindowDays);
    return {
      urgency: "no_date",
      status: missed ? "missed" : "no_date",
      missed,
      daysUntil: null,
    };
  }

  const localNow = getLocalParts(now, assessment.due.tz || tz);
  const dueDate = dueCalendarDate(assessment.due);
  const days = diffCalendarDays(localNow.date, dueDate);

  if (isAssessmentMissed(assessment, now, tz, lateWindowDays)) {
    return { urgency: "no_date", status: "missed", missed: true, daysUntil: days };
  }

  if (days < 0) return { urgency: "overdue", status: "overdue", missed: false, daysUntil: days };
  if (days === 0) {
    if (!assessment.due.dateOnly && assessment.due.instant) {
      const dueMs = Date.parse(assessment.due.instant);
      if (Number.isFinite(dueMs) && dueMs < now.getTime()) {
        return { urgency: "overdue", status: "overdue", missed: false, daysUntil: 0 };
      }
    }
    return { urgency: "due_today", status: "due_today", missed: false, daysUntil: 0 };
  }
  if (days <= 3) return { urgency: "due_soon", status: "due_soon", missed: false, daysUntil: days };
  return { urgency: "upcoming", status: "upcoming", missed: false, daysUntil: days };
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
    .filter(
      (m) =>
        m.day === local.weekday &&
        (!m.startDate || local.date >= m.startDate) &&
        (!m.endDate || local.date <= m.endDate),
    )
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

  const unfinishedAssessments = semester.assessments
    .filter(
      (a) =>
        a.score === null &&
        (a.state === "upcoming" || a.state === "missing" || a.state === "missed"),
    )
    .map((assessment) => {
      const { urgency, status, missed, daysUntil } = classifyUrgency(assessment, now, tz);
      return {
        assessment,
        course: coursesById.get(assessment.courseId),
        urgency,
        status,
        missed,
        daysUntil,
      };
    })
    .sort((a, b) => dueSortKeyMs(a.assessment.due) - dueSortKeyMs(b.assessment.due));

  const missedAssessments = unfinishedAssessments
    .filter((item) => item.missed)
    .sort((a, b) => {
      const aHasDue = Boolean(a.assessment.due);
      const bHasDue = Boolean(b.assessment.due);
      if (aHasDue !== bHasDue) return aHasDue ? -1 : 1;
      return dueSortKeyMs(b.assessment.due) - dueSortKeyMs(a.assessment.due);
    });

  const activeAssessments = unfinishedAssessments.filter((item) => !item.missed);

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
    missedAssessments,
    pendingChanges,
    openTasks,
  };
}
