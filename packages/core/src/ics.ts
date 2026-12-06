import type { Assessment, ClassMeeting, Course, DueAt, ExamEvent, IsoDate, SemesterView, Weekday } from "@hayzen/contracts";
import { addCalendarDays, DEFAULT_TIMEZONE, dueCalendarDate, localDateTimeToUtcMs } from "./time.js";

/**
 * iCalendar (RFC 5545) export of the semester: weekly classes, official exams and open deadlines,
 * for Google Calendar, Apple Calendar and Outlook. Pure and deterministic: same semester, same
 * `now`, same file. UIDs are stable so re-importing updates events instead of duplicating them.
 */
export interface IcsOptions {
  readonly now: Date;
  readonly tz?: string;
  /** Classes without an end date repeat this many weeks (a term is ~13). */
  readonly defaultWeeks?: number;
  readonly include?: { readonly classes?: boolean; readonly exams?: boolean; readonly deadlines?: boolean };
}

const WEEKDAY_INDEX: Readonly<Record<Weekday, number>> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const RRULE_DAY: Readonly<Record<Weekday, string>> = { Mon: "MO", Tue: "TU", Wed: "WE", Thu: "TH", Fri: "FR", Sat: "SA", Sun: "SU" };
const KIND_LABEL: Readonly<Record<ClassMeeting["kind"], string>> = {
  Lecture: "Lecture",
  Lab: "Lab",
  Tutorial: "Tutorial",
  Seminar: "Seminar",
  OfficeHours: "Office hours",
};

/** Escapes TEXT values (RFC 5545 §3.3.11). */
export function icsEscape(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Folds a content line at 75 octets (RFC 5545 §3.1), never splitting a UTF-8 sequence. */
export function icsFold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of line) {
    const size = enc.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74; // continuation lines start with a space
    if (bytes + size > limit) {
      out.push(current);
      current = "";
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join("\r\n ");
}

function utcStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function localStamp(date: IsoDate, time: string): string {
  return `${date.replace(/-/g, "")}T${time.replace(":", "")}00`;
}

function weekdayOfDate(date: IsoDate): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12)).getUTCDay();
}

/** First date on or after `from` that falls on `day`. */
function firstOnOrAfter(from: IsoDate, day: Weekday): IsoDate {
  const delta = (WEEKDAY_INDEX[day] - weekdayOfDate(from) + 7) % 7;
  return addCalendarDays(from, delta);
}

function event(lines: ReadonlyArray<string | null>): string[] {
  return ["BEGIN:VEVENT", ...lines.filter((l): l is string => l !== null), "END:VEVENT"];
}

function alarm(trigger: string, description: string): string[] {
  return ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsEscape(description)}`, `TRIGGER:${trigger}`, "END:VALARM"];
}

function courseLabel(courses: ReadonlyMap<string, Course>, courseId: string | undefined, fallback?: string): string {
  const course = courseId ? courses.get(courseId) : undefined;
  return course?.code ?? fallback ?? "Course";
}

function meetingEvents(m: ClassMeeting, courses: ReadonlyMap<string, Course>, tz: string, today: IsoDate, weeks: number, stamp: string): string[] {
  const start = firstOnOrAfter(m.startDate ?? today, m.day);
  const lastDay = m.endDate ?? addCalendarDays(start, weeks * 7 - 1);
  if (lastDay < start) return [];
  const until = utcStamp(localDateTimeToUtcMs(lastDay, 23, 59, 59, tz));
  const code = courseLabel(courses, m.courseId, m.courseCode);
  const course = courses.get(m.courseId);
  const description = [course?.name, m.section ? `Section ${m.section}` : null, m.instructor].filter(Boolean).join("\n");
  return event([
    `UID:${m.id}@hayzen`,
    `DTSTAMP:${stamp}`,
    `SUMMARY:${icsEscape(`${code} ${KIND_LABEL[m.kind]}`)}`,
    `DTSTART;TZID=${tz}:${localStamp(start, m.startTime)}`,
    `DTEND;TZID=${tz}:${localStamp(start, m.endTime)}`,
    `RRULE:FREQ=WEEKLY;BYDAY=${RRULE_DAY[m.day]};UNTIL=${until}`,
    m.location ? `LOCATION:${icsEscape(m.location)}` : null,
    description ? `DESCRIPTION:${icsEscape(description)}` : null,
    "CATEGORIES:Class",
  ]);
}

function examEvents(e: ExamEvent, courses: ReadonlyMap<string, Course>, tz: string, stamp: string): string[] {
  const code = courseLabel(courses, e.courseId, e.courseCode);
  const where = e.delivery === "online" ? "Online" : e.location;
  const description = [e.title, e.rows ? `Rows ${e.rows}` : null, e.delivery === "tba" ? "Location to be announced" : null].filter(Boolean).join("\n");
  return [
    ...event([
      `UID:${e.id}@hayzen`,
      `DTSTAMP:${stamp}`,
      `SUMMARY:${icsEscape(`${code} ${e.examType} exam`)}`,
      `DTSTART;TZID=${tz}:${localStamp(e.date, e.startTime)}`,
      `DTEND;TZID=${tz}:${localStamp(e.date, e.endTime)}`,
      where ? `LOCATION:${icsEscape(where)}` : null,
      description ? `DESCRIPTION:${icsEscape(description)}` : null,
      "CATEGORIES:Exam",
    ]).slice(0, -1),
    ...alarm("-P1D", `${code} exam tomorrow`),
    "END:VEVENT",
  ];
}

function deadlineEvents(a: Assessment, due: DueAt, courses: ReadonlyMap<string, Course>, stamp: string): string[] {
  const code = courseLabel(courses, a.courseId);
  const summary = `${code}: ${a.title}${a.weight !== null ? ` (${a.weight}%)` : ""}`;
  const timed = !due.dateOnly && due.instant && Number.isFinite(Date.parse(due.instant));
  const date = dueCalendarDate(due);
  const when = timed
    ? [`DTSTART:${utcStamp(Date.parse(due.instant!))}`, `DTEND:${utcStamp(Date.parse(due.instant!))}`]
    : [`DTSTART;VALUE=DATE:${date.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${addCalendarDays(date, 1).replace(/-/g, "")}`];
  return [
    ...event([
      `UID:${a.id}@hayzen`,
      `DTSTAMP:${stamp}`,
      `SUMMARY:${icsEscape(summary)}`,
      ...when,
      "TRANSP:TRANSPARENT",
      a.notes ? `DESCRIPTION:${icsEscape(a.notes)}` : null,
      "CATEGORIES:Deadline",
    ]).slice(0, -1),
    ...alarm("-P1D", `${summary} is due tomorrow`),
    "END:VEVENT",
  ];
}

/** Assessments still worth a calendar entry: dated and not yet handed in, graded or excused. */
function isOpenDeadline(a: Assessment): a is Assessment & { due: DueAt } {
  return a.due !== undefined && a.score === null && (a.state === "upcoming" || a.state === "missing");
}

export function buildSemesterIcs(semester: SemesterView, opts: IcsOptions): string {
  const tz = opts.tz ?? DEFAULT_TIMEZONE;
  const include = { classes: true, exams: true, deadlines: true, ...opts.include };
  const weeks = opts.defaultWeeks ?? 14;
  const stamp = utcStamp(opts.now.getTime());
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(opts.now) as IsoDate;
  const courses = new Map<string, Course>(semester.courses.map((c) => [c.id, c]));

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Hayzen//Semester export//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsEscape(semester.termLabel ? `Hayzen · ${semester.termLabel}` : "Hayzen")}`,
    `X-WR-TIMEZONE:${tz}`,
  ];
  if (include.classes) for (const m of semester.meetings) lines.push(...meetingEvents(m, courses, tz, today, weeks, stamp));
  if (include.exams) for (const e of semester.exams ?? []) if (e.date >= today) lines.push(...examEvents(e, courses, tz, stamp));
  if (include.deadlines) for (const a of semester.assessments) if (isOpenDeadline(a)) lines.push(...deadlineEvents(a, a.due, courses, stamp));
  lines.push("END:VCALENDAR");
  return lines.map(icsFold).join("\r\n") + "\r\n";
}
