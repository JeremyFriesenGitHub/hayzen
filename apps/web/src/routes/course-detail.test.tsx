import {
  classifyUrgency,
  createDemoSemester,
  evaluateCourseGrades,
  parseDueAt,
} from "@hayzen/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { OfflinePreviewTransport } from "~/rpc/offline";
import {
  AssessmentTable,
  assessmentRestoreInput,
  awaitsDate,
  firstOpenTable,
  LmsUpdates,
  Simulator,
  titleSaysCategory,
  validateNumberCell,
} from "./course-detail";

const now = new Date("2026-10-14T14:00:00-04:00");
vi.mock("~/state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/store")>()),
  useHayzen: () => ({}),
  useUi: () => ({}),
  useNow: () => now,
}));

it("offers a score for past-due open work but not explicit misses or practice", () => {
  const demo = createDemoSemester(now);
  const course = { ...demo.courses[0]!, grading: undefined, syllabus: undefined };
  const item = {
    courseId: course.id,
    kind: "Assignment" as const,
    score: null,
    state: "upcoming" as const,
    sourceIds: [],
  };
  const overdue = {
    ...item,
    id: demo.assessments[0]!.id,
    title: "Late lab",
    weight: 80,
    due: parseDueAt("2026-10-01T12:00:00Z"),
    submittable: false,
  };
  const items = [
    overdue,
    { ...item, id: demo.assessments[1]!.id, title: "Missed", weight: 20, state: "missed" as const },
    { ...item, id: demo.assessments[2]!.id, title: "Practice", weight: 0 },
  ];
  expect(classifyUrgency(overdue, now).missed).toBe(true);
  expect(evaluateCourseGrades(course, items).simulation.openWeight).toBe(80);
  const html = renderToStaticMarkup(<Simulator course={course} items={items} />);
  expect(html).toContain("What-if score on Late lab");
  expect(html).not.toContain("What-if score on Missed");
  expect(html).not.toContain("What-if score on Practice");
  for (const score of [0, 90]) {
    const { simulation } = evaluateCourseGrades(course, items, 80, { [overdue.id]: score });
    expect(simulation.projectedFinal).toBe(score * 0.8);
    expect(simulation.heaviestOpen).toBeNull();
  }
});

describe("course-detail assessment undo restore", () => {
  it("preserves grading category and keeps course weights at 100% after delete + undo", async () => {
    const transport = new OfflinePreviewTransport();
    const initial = await transport.call("semester.get");
    const comp = initial.courses.find((c) => c.code === "COMP 3005")!;
    const assignmentsCat = comp.grading!.categories[0]!;

    const created = await transport.call("assessment.create", {
      courseId: comp.id,
      title: "Undo Category Regression",
      kind: "Assignment",
      weight: 5,
      categoryId: assignmentsCat.id,
    });
    expect(created.categoryId).toBe(assignmentsCat.id);

    await transport.call("assessment.delete", { id: created.id });
    const restored = await transport.call("assessment.create", assessmentRestoreInput(created));

    expect(restored.categoryId).toBe(assignmentsCat.id);

    const after = await transport.call("semester.get");
    const compItems = after.assessments.filter((a) => a.courseId === comp.id);
    const grades = evaluateCourseGrades(comp, compItems);
    expect(grades.summary.totalWeight).toBe(100);
    expect(grades.notes.some((n) => n.includes("Grading weights total"))).toBe(false);
  });
});

describe("course-detail inline number cell validation", () => {
  it("rejects non-numeric and out-of-range inputs with explicit range messages while allowing bonus scores up to 150%", () => {
    expect(validateNumberCell("abc", 150)).toEqual({ ok: false, message: "Enter 0–150%" });
    expect(validateNumberCell("-1", 150)).toEqual({ ok: false, message: "Enter 0–150%" });
    expect(validateNumberCell("151", 150)).toEqual({ ok: false, message: "Enter 0–150%" });
    expect(validateNumberCell("105", 100)).toEqual({ ok: false, message: "Enter 0–100%" });

    expect(validateNumberCell("", 150)).toEqual({ ok: true, value: null });
    expect(validateNumberCell("88.5%", 150)).toEqual({ ok: true, value: 88.5 });
    expect(validateNumberCell("110", 150)).toEqual({ ok: true, value: 110 });
    expect(validateNumberCell("100", 100)).toEqual({ ok: true, value: 100 });
  });
});

describe("course-detail assessment table", () => {
  it("says a category only when the title does not", () => {
    for (const [title, category] of [
      ["Assignment 1: Relational Algebra", "Assignments"],
      ["In class quiz 3", "In Class Quizzes"],
      ["Final Exam", "Final Exam"],
      ["Midterm Exam", "Midterm"],
      ["Présentation 2", "Présentations"],
    ] as const)
      expect(titleSaysCategory(title, category)).toBe(true);
    for (const [title, category] of [
      ["Lab 3", "Participation"],
      ["Test 1", "Term tests and labs"],
      ["Classwork 2", "Class"],
      ["Report", "2026"],
    ] as const)
      expect(titleSaysCategory(title, category)).toBe(false);
  });

  it("names the columns once and leaves out what every row repeats", () => {
    const demo = createDemoSemester(now);
    const course = demo.courses[0]!;
    const base = {
      ...demo.assessments[0]!,
      due: undefined,
      score: null,
      state: "graded" as const,
      sourceIds: [demo.sources[0]!.id],
    };
    const items = [
      { ...base, id: demo.assessments[1]!.id, title: "Open test", state: "upcoming" as const },
      { ...base, id: demo.assessments[2]!.id, title: "Graded test", score: 80 },
      { ...base, id: demo.assessments[3]!.id, title: "Excused test", state: "excused" as const },
    ];
    const render = (showColumnNames: boolean, showDue = true) =>
      renderToStaticMarkup(
        <AssessmentTable
          title="Tests"
          items={items}
          course={course}
          grades={evaluateCourseGrades(course, items)}
          droppedIds={new Set()}
          demo
          onError={() => undefined}
          showColumnNames={showColumnNames}
          showDue={showDue}
        />,
      );
    expect(render(true)).toContain("<thead><tr");
    expect(render(false)).toContain('<thead class="sr-only">');
    expect(render(true).match(/No date yet/g)).toHaveLength(1);
    expect(render(true)).not.toContain(">Source<");
    expect(render(true, false)).not.toContain(">Due<");
    expect(render(true, false)).not.toContain("No date yet");
  });

  it("does not say No date yet for undated items that already closed or cannot be submitted", () => {
    const demo = createDemoSemester(now);
    const course = demo.courses[0]!;
    const base = {
      ...demo.assessments[0]!,
      due: undefined,
      score: null,
      state: "upcoming" as const,
      sourceIds: [],
    };
    const items = [
      {
        ...base,
        id: demo.assessments[1]!.id,
        title: "Closed quiz",
        closesAt: parseDueAt("2026-10-01T12:00:00Z"),
      },
      {
        ...base,
        id: demo.assessments[2]!.id,
        title: "Locked dropbox",
        submittable: false,
      },
    ];
    const html = renderToStaticMarkup(
      <AssessmentTable
        title="Past / Missed"
        items={items}
        course={course}
        grades={evaluateCourseGrades(course, items)}
        droppedIds={new Set()}
        demo
        onError={() => undefined}
        showColumnNames
        showDue
      />,
    );
    expect(html).not.toContain("No date yet");
    expect(items.some((a) => awaitsDate(a, now))).toBe(false);
    expect(awaitsDate({ ...base, id: demo.assessments[3]!.id, title: "Still open" }, now)).toBe(
      true,
    );
  });

  it("gives visible column names to the first table that starts open", () => {
    const missed = [1, 2, 3, 4];
    const excused = [5];
    expect(
      firstOpenTable([
        { items: [], open: true },
        { items: missed, open: false },
        { items: excused, open: true },
      ]),
    ).toBe(excused);
    expect(
      firstOpenTable([
        { items: missed, open: false },
        { items: [], open: true },
      ]),
    ).toBe(missed);
  });
});

describe("course-detail demo LMS updates guard", () => {
  it("renders demo LMS counters as non-clickable spans instead of external Brightspace buttons", () => {
    const demo = createDemoSemester(new Date("2026-10-14T14:00:00-04:00"));
    const comp = demo.courses.find((c) => c.code === "COMP 3005")!;
    const stat = demo.courses.find((c) => c.code === "STAT 2507")!;

    const demoCompHtml = renderToStaticMarkup(<LmsUpdates course={comp} demo />);
    expect(demoCompHtml).toContain("1 new feedback");
    expect(demoCompHtml).toContain("3 unread posts");
    expect(demoCompHtml).toContain("Sample data");
    expect(demoCompHtml).not.toContain("<button");

    const demoStatHtml = renderToStaticMarkup(<LmsUpdates course={stat} demo />);
    expect(demoStatHtml).toContain("1 unattempted quiz");
    expect(demoStatHtml).not.toContain("<button");

    const liveCompHtml = renderToStaticMarkup(<LmsUpdates course={comp} demo={false} />);
    expect(liveCompHtml).toContain("<button");
    expect(liveCompHtml).toContain("Open assignment feedback on Brightspace");
  });
});
