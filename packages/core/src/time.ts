import type { ClockTime, DueAt, IsoDate, Weekday } from "@hayzen/contracts";

export const DEFAULT_TIMEZONE = "America/Toronto";

const WEEKDAYS: readonly Weekday[] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export interface LocalDateTimeParts {
  readonly date: IsoDate;
  readonly time: ClockTime;
  readonly weekday: Weekday;
  readonly minutesOfDay: number;
}

/** Extract YYYY-MM-DD, HH:MM, weekday and minutes-of-day in a specific IANA timezone (DST-safe). */
export function getLocalParts(instant: Date, tz = DEFAULT_TIMEZONE): LocalDateTimeParts {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(instant);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  const year = pick("year");
  const month = pick("month");
  const day = pick("day");
  const rawHour = pick("hour");
  const hour = rawHour === "24" ? "00" : rawHour;
  const minute = pick("minute");
  const weekdayRaw = pick("weekday").slice(0, 3);
  const weekday = (WEEKDAYS.find((w) => w.toLowerCase() === weekdayRaw.toLowerCase()) ??
    "Mon") as Weekday;

  return {
    date: `${year}-${month}-${day}`,
    time: `${hour}:${minute}`,
    weekday,
    minutesOfDay: Number(hour) * 60 + Number(minute),
  };
}

/** Parse a Brightspace ISO timestamp or YYYY-MM-DD string into a normalized DueAt. */
export function parseDueAt(raw: unknown, tz = DEFAULT_TIMEZONE): DueAt | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { date: trimmed, tz, dateOnly: true };
  }
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(trimmed)) return undefined;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return undefined;
  const instant = new Date(ms);
  const local = getLocalParts(instant, tz);
  return {
    instant: instant.toISOString(),
    date: local.date,
    tz,
    dateOnly: false,
  };
}

/** Resolve the calendar date YYYY-MM-DD for a DueAt in its timezone. */
export function dueCalendarDate(due: DueAt): IsoDate {
  if (due.date) return due.date;
  if (due.instant) return getLocalParts(new Date(due.instant), due.tz).date;
  return "9999-12-31";
}

/** Parse HH:MM into minutes since midnight. */
export function clockToMinutes(time: ClockTime): number {
  const [h, m] = time.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Whole calendar days between two YYYY-MM-DD strings (dst-free UTC noon arithmetic). */
export function diffCalendarDays(fromDate: IsoDate, toDate: IsoDate): number {
  const [fy, fm, fd] = fromDate.split("-").map(Number);
  const [ty, tm, td] = toDate.split("-").map(Number);
  const a = Date.UTC(fy ?? 1970, (fm ?? 1) - 1, fd ?? 1, 12);
  const b = Date.UTC(ty ?? 1970, (tm ?? 1) - 1, td ?? 1, 12);
  return Math.round((b - a) / 86_400_000);
}

/** Add `days` calendar days to a YYYY-MM-DD string safely across DST transitions. */
export function addCalendarDays(date: IsoDate, days: number): IsoDate {
  const [y, m, d] = date.split("-").map(Number);
  const next = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + days, 12));
  const yy = String(next.getUTCFullYear()).padStart(4, "0");
  const mm = String(next.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(next.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/** Sort key in epoch ms (date-only items sort at 23:59 local end-of-day). */
export function dueSortKeyMs(due: DueAt | undefined): number {
  if (!due) return Number.MAX_SAFE_INTEGER;
  if (!due.dateOnly && due.instant) {
    const ms = Date.parse(due.instant);
    if (Number.isFinite(ms)) return ms;
  }
  const date = dueCalendarDate(due);
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y ?? 9999, (m ?? 12) - 1, d ?? 31, 23, 59, 59);
}

/** Human-readable due label (e.g., "Today · 11:59 PM", "Fri Oct 17 · 11:59 PM", "Oct 17"). */
export function formatDueLabel(due: DueAt | undefined, now: Date, tz = DEFAULT_TIMEZONE): string {
  if (!due) return "No due date";
  const effectiveTz = due.tz || tz;
  const nowLocal = getLocalParts(now, effectiveTz);
  const targetDate = dueCalendarDate(due);
  const deltaDays = diffCalendarDays(nowLocal.date, targetDate);

  let dayPart: string;
  if (deltaDays === 0) {
    dayPart = "Today";
  } else if (deltaDays === 1) {
    dayPart = "Tomorrow";
  } else if (deltaDays === -1) {
    dayPart = "Yesterday";
  } else {
    const [y, m, d] = targetDate.split("-").map(Number);
    const noonUtc = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1, 12));
    dayPart = new Intl.DateTimeFormat("en-CA", {
      timeZone: "UTC",
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(noonUtc);
  }

  if (due.dateOnly || !due.instant) return dayPart;
  const timeStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: effectiveTz,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(due.instant));
  return `${dayPart} · ${timeStr}`;
}

export function formatClock12h(clock: ClockTime): string {
  const mins = clockToMinutes(clock);
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

/** True if two time intervals [startA, endA) and [startB, endB) overlap. */
export function meetingsOverlap(
  a: { readonly day: Weekday; readonly startTime: ClockTime; readonly endTime: ClockTime },
  b: { readonly day: Weekday; readonly startTime: ClockTime; readonly endTime: ClockTime },
): boolean {
  if (a.day !== b.day) return false;
  return (
    clockToMinutes(a.startTime) < clockToMinutes(b.endTime) &&
    clockToMinutes(b.startTime) < clockToMinutes(a.endTime)
  );
}
