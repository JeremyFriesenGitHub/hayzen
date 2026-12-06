import type { IsoDate, SemesterView } from "@hayzen/contracts";
import { clockToMinutes, dueCalendarDate, getLocalParts } from "@hayzen/core";
import { useEffect } from "react";
import { clockLabel, meetingOccursOn } from "./format";

/** One desktop notification Hayzen owes the student right now. */
export interface Reminder {
  /** Stable per occurrence, so the same class on the same day never notifies twice. */
  readonly key: string;
  readonly title: string;
  readonly body: string;
  /** Hash route opened when the notification is clicked. */
  readonly route: string;
}

export const CLASS_LEAD_MIN = 10;
export const EXAM_LEAD_MIN = 60;
export const DEADLINE_LEAD_MIN = 120;
export const TASK_LEAD_MIN = 60;
/** Date-only deadlines and tasks get one reminder on the morning they're due. */
export const MORNING_MINUTES = 9 * 60;

function inWindow(minutesUntil: number, lead: number): boolean {
  return minutesUntil > 0 && minutesUntil <= lead;
}

function leadLabel(minutes: number): string {
  if (minutes < 60) return `in ${minutes} min`;
  const h = Math.round(minutes / 60);
  return `in ${h} h`;
}

/**
 * Pure: which reminders are due at `now`. Classes 10 min ahead, exams 1 h ahead, timed deadlines
 * 2 h ahead, timed tasks 1 h ahead, and date-only deadlines/tasks once from 9:00 on the day.
 * Handed-in, graded and excused work never notifies.
 */
export function dueReminders(semester: SemesterView, now: Date, tz: string): Reminder[] {
  const local = getLocalParts(now, tz);
  const today = local.date as IsoDate;
  const nowMin = local.minutesOfDay;
  const codes = new Map(semester.courses.map((c) => [c.id as string, c.code]));
  const out: Reminder[] = [];

  for (const m of semester.meetings) {
    if (!meetingOccursOn(m, today)) continue;
    const until = clockToMinutes(m.startTime) - nowMin;
    if (!inWindow(until, CLASS_LEAD_MIN)) continue;
    const code = codes.get(m.courseId) ?? m.courseCode ?? "Class";
    out.push({
      key: `class:${m.id}:${today}`,
      title: `${code} ${m.kind === "OfficeHours" ? "office hours" : m.kind.toLowerCase()} ${leadLabel(until)}`,
      body: [clockLabel(m.startTime), m.location].filter(Boolean).join(" · "),
      route: "/today",
    });
  }

  for (const e of semester.exams ?? []) {
    if (e.date !== today) continue;
    const until = clockToMinutes(e.startTime) - nowMin;
    if (!inWindow(until, EXAM_LEAD_MIN)) continue;
    const where = e.delivery === "online" ? "Online" : e.location;
    out.push({
      key: `exam:${e.id}`,
      title: `${e.courseCode} ${e.examType.toLowerCase()} exam ${leadLabel(until)}`,
      body: [clockLabel(e.startTime), where, e.rows ? `Rows ${e.rows}` : null].filter(Boolean).join(" · "),
      route: "/calendar",
    });
  }

  for (const a of semester.assessments) {
    if (!a.due || a.score !== null || a.submittable === false) continue;
    if (a.state !== "upcoming" && a.state !== "missing") continue;
    const code = codes.get(a.courseId) ?? "";
    const timed = !a.due.dateOnly && a.due.instant;
    if (timed) {
      const until = Math.round((Date.parse(a.due.instant!) - now.getTime()) / 60_000);
      if (!inWindow(until, DEADLINE_LEAD_MIN)) continue;
      out.push({ key: `due:${a.id}:${a.due.instant}`, title: `${a.title} due ${leadLabel(until)}`, body: code, route: `/courses/${a.courseId}` });
    } else if (dueCalendarDate(a.due) === today && nowMin >= MORNING_MINUTES) {
      out.push({ key: `due:${a.id}:${today}`, title: `${a.title} is due today`, body: code, route: `/courses/${a.courseId}` });
    }
  }

  for (const t of semester.tasks) {
    if (t.done || !t.due) continue;
    const timed = !t.due.dateOnly && t.due.instant;
    if (timed) {
      const until = Math.round((Date.parse(t.due.instant!) - now.getTime()) / 60_000);
      if (inWindow(until, TASK_LEAD_MIN)) out.push({ key: `task:${t.id}:${t.due.instant}`, title: `${t.title} ${leadLabel(until)}`, body: "Task", route: "/today" });
    } else if (dueCalendarDate(t.due) === today && nowMin >= MORNING_MINUTES) {
      out.push({ key: `task:${t.id}:${today}`, title: `${t.title} — today`, body: "Task", route: "/today" });
    }
  }
  return out;
}

const FIRED_KEY = "hayzen.reminders.fired";

function readFired(): string[] {
  try {
    const raw = localStorage.getItem(FIRED_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeFired(list: ReadonlyArray<string>): void {
  try {
    localStorage.setItem(FIRED_KEY, JSON.stringify(list.slice(-300)));
  } catch {
    // ignore: worst case a reminder repeats after a restart
  }
}

/** Asks for notification permission; true when Hayzen may notify. */
export async function enableNotifications(): Promise<boolean> {
  if (typeof Notification === "undefined") return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  return (await Notification.requestPermission()) === "granted";
}

/** Checks every 30 s while Hayzen is open and shows each reminder once. */
export function useReminders(semester: SemesterView | null, enabled: boolean, tz: string): void {
  useEffect(() => {
    if (!enabled || !semester || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const check = () => {
      const fired = readFired();
      const fresh = dueReminders(semester, new Date(), tz).filter((r) => !fired.includes(r.key));
      if (fresh.length === 0) return;
      for (const r of fresh) {
        const n = new Notification(r.title, { body: r.body, tag: r.key, silent: false });
        n.onclick = () => {
          window.focus();
          window.location.hash = `#${r.route}`;
          n.close();
        };
      }
      writeFired([...fired, ...fresh.map((r) => r.key)]);
    };
    check();
    const timer = window.setInterval(check, 30_000);
    return () => window.clearInterval(timer);
  }, [semester, enabled, tz]);
}
