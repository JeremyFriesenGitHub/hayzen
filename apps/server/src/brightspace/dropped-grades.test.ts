import { describe, expect, it } from "vitest";
import { evaluateCourseGrades } from "@hayzen/core";
import {
  enrollmentToCourse,
  parseBrightspaceGradebook,
  parseCourseBrightspacePayload,
} from "./parser.js";

const course = enrollmentToCourse(
  { orgId: "900", code: "SYNT 1001", name: "Synthetic", term: "Fall 2026", canAccess: true },
  0,
  "carleton",
);

/** A grade as `myGradeValues` sends it. A dropped one keeps its points and has 0 / 0 weight. */
const grade = (id: number, name: string, percent: number, weight: number) => ({
  GradeObjectType: 1,
  GradeObjectIdentifier: String(id),
  GradeObjectName: name,
  PointsNumerator: percent / 2,
  PointsDenominator: 50,
  WeightedNumerator: (percent * weight) / 100,
  WeightedDenominator: weight,
  DisplayedGrade: `${percent} %`,
});
const categoryRow = (id: number, name: string, weight: number) => ({
  ...grade(id, name, 80, weight),
  GradeObjectType: 9,
  PointsNumerator: null,
  PointsDenominator: null,
});
/** Each category drops its lowest grade, except the online quizzes. */
const rows = [
  categoryRow(1, "In class quizzes", 46),
  grade(11, "In class quiz 1", 90, 23),
  grade(12, "In class quiz 2", 80, 23),
  grade(13, "In class quiz 3", 60, 0),
  categoryRow(2, "In class tests", 30),
  grade(21, "Test 1", 50, 15),
  grade(22, "Test 2", 70, 15),
  grade(23, "Test 3", 40, 0),
  categoryRow(3, "Online quizzes", 24),
  grade(31, "Online quiz 1", 100, 8),
  grade(32, "Online quiz 2", 100, 8),
  grade(33, "Online quiz 3", 100, 8),
];
const items = (...ids: number[]) => ids.map((Id) => ({ Id, Name: String(Id) }));
const categories = [
  {
    Id: 1,
    Name: "In class quizzes",
    Weight: 46,
    NumberOfLowestToDrop: 1,
    Grades: items(11, 12, 13),
  },
  { Id: 2, Name: "In class tests", Weight: 30, NumberOfLowestToDrop: 1, Grades: items(21, 22, 23) },
  { Id: 3, Name: "Online quizzes", Weight: 24, NumberOfLowestToDrop: 0, Grades: items(31, 32, 33) },
];

function sync(gradesRaw: unknown[], categoriesRaw: unknown) {
  const payload = parseCourseBrightspacePayload({
    course,
    universityId: "carleton",
    timezone: "America/Toronto",
    observedAt: "2026-12-01T18:00:00.000Z",
    gradesRaw,
    gradebook: parseBrightspaceGradebook({ GradingSystem: "Weighted" }, categoriesRaw),
  });
  const graded = { ...course, ...(payload.grading ? { grading: payload.grading } : {}) };
  const grades = evaluateCourseGrades(graded, payload.assessments);
  const titles = new Map(payload.assessments.map((a) => [a.id, a.title]));
  return {
    assessments: payload.assessments,
    dropped: grades.droppedAssessmentIds.map((id) => titles.get(id)).sort(),
    weights: Object.fromEntries(
      payload.assessments.map((a) => [a.title, grades.effectiveWeights[a.id]]),
    ),
    summary: grades.summary,
  };
}

describe("grades Brightspace dropped", () => {
  // Brightspace's own total: 46 x 85% + 30 x 60% + 24 x 100% = 81.1.
  it.each([
    ["the student can read the categories", categories],
    ["Brightspace lists no categories", []],
    ["the categories are forbidden", null],
  ])("matches Brightspace's weights and drops when %s", (_name, categoriesRaw) => {
    const result = sync(rows, categoriesRaw);
    expect(result.dropped).toEqual(["In class quiz 3", "Test 3"]);
    expect(result.weights).toEqual({
      "In class quiz 1": 23,
      "In class quiz 2": 23,
      "In class quiz 3": 0,
      "Test 1": 15,
      "Test 2": 15,
      "Test 3": 0,
      "Online quiz 1": 8,
      "Online quiz 2": 8,
      "Online quiz 3": 8,
    });
    expect(result.summary).toMatchObject({ totalWeight: 100, gradedWeight: 100 });
    expect(result.summary.currentPercent).toBeCloseTo(81.1);
  });

  it("keeps the score of a dropped grade", () => {
    const test3 = sync(rows, []).assessments.find((a) => a.title === "Test 3");
    expect(test3).toMatchObject({ score: 40, state: "graded", drop: "lms" });
  });

  it("does not call other work without weight dropped", () => {
    const result = sync(
      [
        grade(1, "Quiz 1", 80, 10),
        grade(2, "Quiz 2", 70, 10),
        grade(3, "Quiz 3", 90, 0), // Scored higher than one that counts, so no rule dropped it.
        grade(4, "Practice Quiz 4", 10, 0),
        grade(5, "Survey", 10, 0),
      ],
      [],
    );
    expect(result.dropped).toEqual([]);
  });

  it("does not trust weights that do not add up to their categories", () => {
    const shares = [categoryRow(1, "Tests", 30), grade(11, "Test 1", 80, 50)];
    expect(sync(shares, null).assessments[0]?.weight).toBeNull();
  });

  it("keeps readable drop-lowest categories dynamic when future work is still open", () => {
    const openQuiz4 = {
      GradeObjectType: 1,
      GradeObjectIdentifier: "14",
      GradeObjectName: "In class quiz 4",
      PointsNumerator: null,
      PointsDenominator: 50,
      WeightedNumerator: null,
      WeightedDenominator: 0,
      DisplayedGrade: "",
    };
    const withOpen = parseCourseBrightspacePayload({
      course,
      universityId: "carleton",
      timezone: "America/Toronto",
      observedAt: "2026-12-01T18:00:00.000Z",
      gradesRaw: [...rows, openQuiz4],
      gradebook: parseBrightspaceGradebook({ GradingSystem: "Weighted" }, [
        { ...categories[0]!, Grades: items(11, 12, 13, 14) },
        categories[1]!,
        categories[2]!,
      ]),
    });
    const quiz3 = withOpen.assessments.find((a) => a.title === "In class quiz 3")!;
    const quiz4 = withOpen.assessments.find((a) => a.title === "In class quiz 4")!;
    expect(quiz3.drop).toBeUndefined();
    const graded = { ...course, ...(withOpen.grading ? { grading: withOpen.grading } : {}) };
    // If Quiz 4 scores 20%, Quiz 4 (not Quiz 3 at 60%) should be dropped, so all 3 earlier quizzes count.
    const sim = evaluateCourseGrades(graded, withOpen.assessments, 80, { [quiz4.id]: 20 });
    expect(sim.droppedAssessmentIds).toContain(quiz4.id);
    expect(sim.droppedAssessmentIds).not.toContain(quiz3.id);
    expect(sim.simulation.projectedFinal).toBeCloseTo(
      (46 * (90 + 80 + 60)) / 300 + (30 * (50 + 70)) / 200 + 24,
    );
  });
});
