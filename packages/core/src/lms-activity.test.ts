import type { Assessment, AssessmentId, CourseId } from "@hayzen/contracts";
import { describe, expect, it } from "vitest";
import {
  brightspaceDropboxUrl,
  createCompletionLookup,
  isSubmittedLate,
  mergeSyncedAssessment,
  parseBrightspaceInstructors,
  parseBrightspaceMyItems,
  parseBrightspaceUpdates,
  sameOriginNextPath,
} from "./lms-activity.js";

describe("Brightspace Work To Do completion", () => {
  const page = {
    Objects: [
      { OrgUnitId: "500", ItemId: 9001, ActivityType: 3, ItemName: "Lab 1  Report", DueDate: "2026-09-22T18:30:00.000Z", DateCompleted: "2026-09-21T20:00:00.000Z", IsExempt: false },
      { OrgUnitId: "500", ItemId: 9002, ActivityType: 4, ItemName: "Quiz 1", DueDate: "2026-09-29T03:59:59.000Z", DateCompleted: null, IsExempt: false },
      { OrgUnitId: "500", ItemId: 9003, ActivityType: 1, ItemName: "Week 1 notes", DueDate: null, DateCompleted: null },
      { OrgUnitId: "500", ItemId: 9004, ActivityType: 3, ItemName: "Reflection", DueDate: "2026-10-01T03:59:00.000Z", DateCompleted: "2026-09-30T01:00:00.000Z" },
      { OrgUnitId: "500", ItemId: 9005, ActivityType: 3, ItemName: "Reflection", DueDate: "2026-11-01T03:59:00.000Z", DateCompleted: null },
      { OrgUnitId: "501", ItemId: 9006, ActivityType: 3, ItemName: "Lab 1 Report", DueDate: null, DateCompleted: null, IsExempt: true },
    ],
    Next: "https://lms.example.edu/d2l/api/le/1.100/content/myItems/?bookmark=abc",
  };

  it("keeps only dropboxes and quizzes, with completion dates", () => {
    const parsed = parseBrightspaceMyItems(page);
    expect(parsed.items.map((i) => [i.activity, i.name, i.completedAt ?? null])).toEqual([
      ["dropbox", "Lab 1  Report", "2026-09-21T20:00:00.000Z"],
      ["quiz", "Quiz 1", null],
      ["dropbox", "Reflection", "2026-09-30T01:00:00.000Z"],
      ["dropbox", "Reflection", null],
      ["dropbox", "Lab 1 Report", null],
    ]);
    expect(parsed.next).toContain("bookmark=abc");
    expect(parseBrightspaceMyItems({ nope: true }).items).toEqual([]);
  });

  it("matches by course, kind and name, using the due date only to split duplicates", () => {
    const lookup = createCompletionLookup(parseBrightspaceMyItems(page).items);
    expect(lookup.find("500", "dropbox", "lab 1 report")?.completedAt).toBe("2026-09-21T20:00:00.000Z");
    expect(lookup.find("500", "quiz", "Lab 1 Report")).toBeUndefined();
    expect(lookup.find("501", "dropbox", "Lab 1 Report")?.exempt).toBe(true);
    expect(lookup.find("500", "dropbox", "Reflection")).toBeUndefined();
    expect(lookup.find("500", "dropbox", "Reflection", "2026-11-01T03:59:00Z")?.completedAt).toBeUndefined();
    expect(lookup.find("500", "dropbox", "Reflection", "2026-10-01T03:59:00.000Z")?.completedAt).toBe("2026-09-30T01:00:00.000Z");
  });

  it("follows Next links only on the LMS origin", () => {
    expect(sameOriginNextPath(page.Next, "https://lms.example.edu")).toBe("/d2l/api/le/1.100/content/myItems/?bookmark=abc");
    expect(sameOriginNextPath("/d2l/api/le/1.100/content/myItems/?b=1", "https://lms.example.edu")).toBe("/d2l/api/le/1.100/content/myItems/?b=1");
    expect(sameOriginNextPath("https://evil.example.com/d2l/api/x", "https://lms.example.edu")).toBeNull();
  });
});

describe("Brightspace course extras", () => {
  it("reads unread feedback and discussion counts", () => {
    expect(parseBrightspaceUpdates({ UnreadAssignmentFeedback: 4, UnreadDiscussions: 8, UnattemptedQuizzes: 2 })).toEqual({ unreadFeedback: 4, unreadDiscussions: 8 });
    expect(parseBrightspaceUpdates({ UnreadAssignmentFeedback: -1 })).toEqual({ unreadFeedback: 0, unreadDiscussions: 0 });
    expect(parseBrightspaceUpdates(null)).toBeNull();
  });

  it("keeps instructors and drops every other role", () => {
    const rows = [
      { RoleId: 109, DisplayName: "Ada Example", Email: "ada@example.edu" },
      { RoleId: 110, DisplayName: "A Classmate", Email: "classmate@example.edu" },
      { RoleId: 109, FirstName: "Alan", LastName: "Sample", Email: "not-an-email" },
    ];
    expect(parseBrightspaceInstructors({ Objects: rows }, [109])).toEqual({ instructor: "Ada Example, Alan Sample", email: "ada@example.edu" });
    expect(parseBrightspaceInstructors({ Objects: rows }, [])).toEqual({});
  });

  it("links open dropboxes to their submit page and closed ones to the list", () => {
    expect(brightspaceDropboxUrl("https://lms.example.edu", "500", "77", true)).toBe("https://lms.example.edu/d2l/lms/dropbox/user/folder_submit_files.d2l?db=77&ou=500");
    expect(brightspaceDropboxUrl("https://lms.example.edu", "500", "77", false)).toBe("https://lms.example.edu/d2l/lms/dropbox/user/folders_list.d2l?ou=500");
  });
});

describe("mergeSyncedAssessment", () => {
  const base: Assessment = {
    id: "asmt_bs_500_drop_1" as AssessmentId,
    courseId: "course_bs_500" as CourseId,
    title: "Lab 1",
    kind: "Lab",
    weight: null,
    score: null,
    state: "upcoming",
    sourceIds: [],
  };

  it("lets the LMS decide status for tracked items", () => {
    const fresh: Assessment = { ...base, submissionTracked: true };
    expect(mergeSyncedAssessment({ ...base, state: "submitted" }, fresh).state).toBe("upcoming");
    const done: Assessment = { ...base, submissionTracked: true, submittedAt: "2026-09-21T20:00:00.000Z", state: "submitted" };
    expect(mergeSyncedAssessment(base, done).state).toBe("submitted");
  });

  it("keeps what only the student knows", () => {
    const prev: Assessment = { ...base, state: "submitted", notes: "Handed in on paper", weight: 5 };
    const merged = mergeSyncedAssessment(prev, base);
    expect(merged).toMatchObject({ state: "submitted", notes: "Handed in on paper", weight: 5 });
    expect(mergeSyncedAssessment({ ...base, state: "excused" }, { ...base, submissionTracked: true }).state).toBe("excused");
    expect(mergeSyncedAssessment({ ...base, score: 80, state: "graded" }, base)).toMatchObject({ score: 80, state: "graded" });
    expect(mergeSyncedAssessment({ ...base, state: "excused" }, { ...base, score: 90, state: "graded" }).state).toBe("graded");
  });
});

describe("isSubmittedLate", () => {
  const due = { date: "2026-10-16", instant: "2026-10-17T03:59:00.000Z", tz: "America/Toronto", dateOnly: false } as const;
  it("compares the LMS hand-in time with the due instant, with a one-minute grace", () => {
    expect(isSubmittedLate({ due, submittedAt: "2026-10-17T03:30:00.000Z" })).toBe(false);
    expect(isSubmittedLate({ due, submittedAt: "2026-10-17T03:59:45.000Z" })).toBe(false);
    expect(isSubmittedLate({ due, submittedAt: "2026-10-17T04:05:00.000Z" })).toBe(true);
  });
  it("treats a date-only due as ending at 23:59:59 local time", () => {
    const dateOnly = { date: "2026-10-16", tz: "America/Toronto", dateOnly: true } as const;
    // 23:30 EDT on the due day is on time; 00:30 the next day is late.
    expect(isSubmittedLate({ due: dateOnly, submittedAt: "2026-10-17T03:30:00.000Z" })).toBe(false);
    expect(isSubmittedLate({ due: dateOnly, submittedAt: "2026-10-17T04:30:00.000Z" })).toBe(true);
  });
  it("says nothing without a submission time or a due date", () => {
    expect(isSubmittedLate({ due })).toBeNull();
    expect(isSubmittedLate({ submittedAt: "2026-10-17T04:05:00.000Z" })).toBeNull();
    expect(isSubmittedLate({ due, submittedAt: "not a date" })).toBeNull();
  });
});
