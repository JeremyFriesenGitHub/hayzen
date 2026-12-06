import { describe, expect, it } from "vitest";
import type { AssessmentId, CourseId, MeetingId, SemesterView } from "@hayzen/contracts";
import { createDemoSemester } from "./demo.js";
import { buildSemesterIcs, icsEscape, icsFold } from "./ics.js";

const NOW = new Date("2026-09-14T14:00:00Z");

function unfold(ics: string): string[] {
  return ics.replace(/\r\n /g, "").split("\r\n");
}

describe("icsEscape / icsFold", () => {
  it("escapes the RFC 5545 special characters", () => {
    expect(icsEscape(String.raw`a,b;c\d` + "\ne")).toBe(String.raw`a\,b\;c\\d\ne`);
  });

  it("folds long lines at 75 octets without splitting characters", () => {
    const line = `SUMMARY:${"é".repeat(60)}`;
    const folded = icsFold(line);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe(line);
  });
});

describe("buildSemesterIcs", () => {
  const base: SemesterView = {
    ...createDemoSemester(NOW),
    courses: [{ id: "c1" as CourseId, code: "COMP 1405", name: "Intro, to CS", color: "denim", term: "Fall 2026", universityId: "carleton" }],
    meetings: [
      {
        id: "m1" as MeetingId,
        courseId: "c1" as CourseId,
        kind: "Lecture",
        day: "Wed",
        startTime: "10:05",
        endTime: "11:25",
        location: "SA 302",
        startDate: "2026-09-08",
        endDate: "2026-12-09",
      },
    ],
    exams: [],
    assessments: [
      {
        id: "a1" as AssessmentId,
        courseId: "c1" as CourseId,
        title: "Assignment 1",
        kind: "Assignment",
        due: { instant: "2026-09-25T03:59:00.000Z", date: "2026-09-24", tz: "America/Toronto", dateOnly: false },
        weight: 5,
        score: null,
        state: "upcoming",
        sourceIds: [],
      },
      {
        id: "a2" as AssessmentId,
        courseId: "c1" as CourseId,
        title: "Done already",
        kind: "Assignment",
        due: { date: "2026-09-30", tz: "America/Toronto", dateOnly: true },
        weight: 5,
        score: null,
        state: "submitted",
        sourceIds: [],
      },
    ],
  };

  it("writes a weekly class on its first real day, until the term ends", () => {
    const lines = unfold(buildSemesterIcs(base, { now: NOW, tz: "America/Toronto" }));
    expect(lines).toContain("UID:m1@hayzen");
    expect(lines).toContain("DTSTART;TZID=America/Toronto:20260909T100500");
    expect(lines).toContain("DTEND;TZID=America/Toronto:20260909T112500");
    // 23:59:59 on Dec 9 in Toronto is 04:59:59Z on Dec 10.
    expect(lines).toContain("RRULE:FREQ=WEEKLY;BYDAY=WE;UNTIL=20261210T045959Z");
    expect(lines).toContain("SUMMARY:COMP 1405 Lecture");
    expect(lines).toContain(String.raw`DESCRIPTION:Intro\, to CS`);
  });

  it("includes open deadlines only, with a reminder the day before", () => {
    const ics = buildSemesterIcs(base, { now: NOW, tz: "America/Toronto" });
    const lines = unfold(ics);
    expect(lines).toContain("SUMMARY:COMP 1405: Assignment 1 (5%)");
    expect(lines).toContain("DTSTART:20260925T035900Z");
    expect(lines).toContain("TRIGGER:-P1D");
    expect(ics).not.toContain("Done already");
  });

  it("is a well-formed calendar with CRLF line endings and is deterministic", () => {
    const a = buildSemesterIcs(base, { now: NOW });
    const b = buildSemesterIcs(base, { now: NOW });
    expect(a).toBe(b);
    expect(a.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(a.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(a.split("BEGIN:VEVENT").length).toBe(a.split("END:VEVENT").length);
    expect(/[^\r]\n/.test(a)).toBe(false);
  });

  it("can leave out a kind of event", () => {
    const ics = buildSemesterIcs(base, { now: NOW, include: { classes: false } });
    expect(ics).not.toContain("UID:m1@hayzen");
    expect(ics).toContain("UID:a1@hayzen");
  });
});

describe("24-hour clock", () => {
  it("formats class times and due labels either way", async () => {
    const { formatClock, formatDueLabel } = await import("./time.js");
    expect(formatClock("14:05" as never)).toBe("2:05 PM");
    expect(formatClock("14:05" as never, false)).toBe("14:05");
    expect(formatClock("09:30" as never, false)).toBe("09:30");
    const due = { instant: "2026-09-25T03:59:00.000Z", date: "2026-09-24", tz: "America/Toronto", dateOnly: false } as const;
    expect(formatDueLabel(due, NOW, "America/Toronto", { hour12: false })).toMatch(/23:59$/);
    expect(formatDueLabel(due, NOW, "America/Toronto")).toMatch(/11:59/);
  });
});
