import type { AssessmentId, CourseId, ExamId, MeetingId, SemesterView, TaskId } from "@hayzen/contracts";
import { createDemoSemester } from "@hayzen/core";
import { describe, expect, it } from "vitest";
import { dueReminders } from "./reminders";

const TZ = "America/Toronto";
// Wednesday Sept 16 2026, 09:55 in Toronto (13:55Z).
const NOW = new Date("2026-09-16T13:55:00Z");

function semester(patch: Partial<SemesterView>): SemesterView {
  return {
    ...createDemoSemester(NOW),
    courses: [{ id: "c1" as CourseId, code: "COMP 1405", name: "Intro", color: "denim", term: "Fall 2026", universityId: "carleton" }],
    meetings: [],
    exams: [],
    assessments: [],
    tasks: [],
    ...patch,
  };
}

describe("dueReminders", () => {
  it("reminds 10 minutes before a class that meets today, and not after it starts", () => {
    const s = semester({
      meetings: [{ id: "m1" as MeetingId, courseId: "c1" as CourseId, kind: "Lecture", day: "Wed", startTime: "10:05", endTime: "11:25", location: "SA 302" }],
    });
    const [r] = dueReminders(s, NOW, TZ);
    expect(r?.title).toBe("COMP 1405 lecture in 10 min");
    expect(r?.body).toContain("SA 302");
    expect(r?.key).toBe("class:m1:2026-09-16");
    expect(dueReminders(s, new Date("2026-09-16T14:06:00Z"), TZ)).toEqual([]);
    expect(dueReminders(s, new Date("2026-09-16T13:40:00Z"), TZ)).toEqual([]);
  });

  it("reminds an hour before an exam", () => {
    const s = semester({
      exams: [{ id: "e1" as ExamId, courseCode: "COMP 1405", title: "Final", examType: "Final", date: "2026-09-16", startTime: "10:30", endTime: "12:30", delivery: "in_person", alternate: false, sourceIds: [], location: "FH 2000" }],
    });
    expect(dueReminders(s, NOW, TZ).map((r) => r.title)).toEqual(["COMP 1405 final exam in 35 min"]);
  });

  it("skips work already handed in and reminds open timed deadlines 2 hours ahead", () => {
    const due = { instant: "2026-09-16T15:30:00.000Z", date: "2026-09-16", tz: TZ, dateOnly: false } as const;
    const s = semester({
      assessments: [
        { id: "a1" as AssessmentId, courseId: "c1" as CourseId, title: "Lab 2", kind: "Lab", due, weight: 2, score: null, state: "upcoming", sourceIds: [] },
        { id: "a2" as AssessmentId, courseId: "c1" as CourseId, title: "Lab 1", kind: "Lab", due, weight: 2, score: null, state: "submitted", sourceIds: [] },
      ],
    });
    expect(dueReminders(s, NOW, TZ).map((r) => r.title)).toEqual(["Lab 2 due in 2 h"]);
  });

  it("gives date-only work one morning reminder", () => {
    const s = semester({
      tasks: [{ id: "t1" as TaskId, title: "Print notes", done: false, createdAt: NOW.toISOString(), due: { date: "2026-09-16", tz: TZ, dateOnly: true } }],
    });
    expect(dueReminders(s, NOW, TZ).map((r) => r.key)).toEqual(["task:t1:2026-09-16"]);
    expect(dueReminders(s, new Date("2026-09-16T12:00:00Z"), TZ)).toEqual([]); // 08:00 local
  });
});
