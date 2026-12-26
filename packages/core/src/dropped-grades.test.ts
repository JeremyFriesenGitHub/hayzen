import { describe, expect, it } from "vitest";
import type { Assessment, AssessmentId, CategoryId, Course, CourseId } from "@hayzen/contracts";
import { evaluateCourseGrades, isDropped, isOpenGradeItem, withDropped } from "./grades.js";
import { evaluateGradePlan } from "./grade-plan.js";
import { mergeSyncedAssessment } from "./lms-activity.js";

const course = (grading?: Course["grading"]): Course => ({
  id: "course_1" as CourseId,
  code: "SYNT 1001",
  name: "Synthetic",
  color: "moss",
  term: "Fall 2026",
  universityId: "carleton",
  ...(grading ? { grading } : {}),
});
const test = (n: number, score: number | null, extra: Partial<Assessment> = {}): Assessment => ({
  id: `test_${n}` as AssessmentId,
  courseId: "course_1" as CourseId,
  title: `Test ${n}`,
  kind: "Exam",
  weight: 20,
  score,
  state: score === null ? "upcoming" : "graded",
  sourceIds: [],
  ...extra,
});
const tests = "tests" as CategoryId;
const bestThreeOfFour: Course["grading"] = {
  categories: [
    {
      id: tests,
      name: "Tests",
      weight: 60,
      dropLowest: 1,
      expectedItems: 4,
      itemWeighting: "equal",
    },
  ],
};

describe("dropped grades", () => {
  it("counts a dropped grade for nothing when the course has plain weights", () => {
    const items = [test(1, 90), test(2, 80), test(3, 70), test(4, 10, { weight: 5, drop: "lms" })];
    const grades = evaluateCourseGrades(course(), items);
    expect(grades.summary).toMatchObject({ totalWeight: 60, gradedWeight: 60, currentPercent: 80 });
    expect(grades.droppedAssessmentIds).toEqual(["test_4"]);
    expect(grades.effectiveWeights.test_4).toBe(0);
    expect(grades.notes).toContain("Test 4 is dropped, so not counted.");
  });

  it("uses up a drop-lowest rule instead of dropping a second grade", () => {
    const inTests = { categoryId: tests };
    const items = [
      test(1, 90, inTests),
      test(2, 80, inTests),
      test(3, 70, { ...inTests, drop: "student" }),
      test(4, 10, inTests),
    ];
    const grades = evaluateCourseGrades(course(bestThreeOfFour), items);
    expect(grades.droppedAssessmentIds).toEqual(["test_3"]);
    expect(grades.summary.currentPercent).toBeCloseTo(60);
    expect(grades.effectiveWeights).toMatchObject({ test_1: 20, test_3: 0, test_4: 20 });
    expect(grades.notes.some((n) => n.includes("the outline expects"))).toBe(false);
  });

  it("shares a category's weight between what is left when the student drops one", () => {
    const grading: Course["grading"] = {
      categories: [{ id: tests, name: "Tests", weight: 60, dropLowest: 0, itemWeighting: "equal" }],
    };
    const items = [1, 2, 3].map((n) => test(n, 80, { categoryId: tests }));
    items[2] = { ...items[2]!, score: 0, drop: "student" };
    const grades = evaluateCourseGrades(course(grading), items);
    expect(grades.effectiveWeights.test_1).toBe(30);
    expect(grades.summary).toMatchObject({ gradedWeight: 60, currentPercent: 80 });
  });

  it("follows the LMS on each sync but keeps the student's own choice", () => {
    const lmsDrops = test(4, 10, { weight: null, drop: "lms" });
    const lmsCounts = test(4, 10);
    expect(mergeSyncedAssessment(lmsDrops, lmsCounts).drop).toBeUndefined();
    expect(mergeSyncedAssessment(lmsCounts, lmsDrops).drop).toBe("lms");

    const byStudent = withDropped(lmsCounts, true);
    expect(isDropped(mergeSyncedAssessment(byStudent, lmsCounts))).toBe(true);
    expect(withDropped(byStudent, false).drop).toBeUndefined();

    const kept = withDropped(lmsDrops, false);
    expect(isDropped(kept)).toBe(false);
    expect(mergeSyncedAssessment(kept, lmsDrops).drop).toBe("kept");
    expect(withDropped(kept, true).drop).toBe("lms");
    expect(mergeSyncedAssessment(kept, lmsCounts).drop).toBeUndefined();
  });

  it("treats ungraded dropped items as closed in isOpenGradeItem and excludes dropped items in direct evaluateGradePlan", () => {
    const c = course();
    const ungradedDropped = test(1, null, { weight: 20, drop: "student" });
    expect(isOpenGradeItem(c, ungradedDropped)).toBe(false);

    const plan = {
      components: [
        {
          name: "Tests",
          weight: 50,
          items: [
            { title: "Test 1", assessmentId: "test_1" as AssessmentId },
            { title: "Test 2", assessmentId: "test_2" as AssessmentId },
          ],
        },
        {
          name: "Final",
          weight: 50,
          items: [{ title: "Final", assessmentId: "test_3" as AssessmentId }],
        },
      ],
      minimums: [],
    };
    const items = [
      test(1, 90),
      test(2, 10, { drop: "student" }),
      test(3, null, { title: "Final", weight: 50 }),
    ];
    const direct = evaluateGradePlan(plan, items, 80);
    const viaCourse = evaluateCourseGrades(
      {
        ...c,
        syllabus: {
          schemaVersion: 1,
          materialId: "mat_1",
          contentHash: "a".repeat(64),
          consolidatedAt: "2026-09-01T00:00:00.000Z",
          facts: [],
          plan,
        },
      },
      items,
      80,
    );
    expect(direct.summary.currentPercent).toBeCloseTo(90);
    expect(direct.summary.currentPercent).toBeCloseTo(viaCourse.summary.currentPercent!);
    expect(direct.droppedAssessmentIds).toContain("test_2");
    expect(direct.effectiveWeights.test_2).toBe(0);
  });
});
