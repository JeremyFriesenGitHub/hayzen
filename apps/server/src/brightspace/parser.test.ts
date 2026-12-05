import { describe, expect, it } from "vitest";
import {
  computeTrustedWeights,
  enrollmentToCourse,
  parseBrightspaceEnrollments,
  parseBrightspaceGradebook,
  parseCourseBrightspacePayload,
} from "./parser.js";

describe("Brightspace D2L parser", () => {
  it("cleans course enrollments and ignores inaccessible org units", () => {
    const parsed = parseBrightspaceEnrollments({
      Items: [
        {
          OrgUnit: {
            Id: 123456,
            Name: "Merged COMP 3005 A:B Database Management Systems (LEC) Fall 2026 [34469]",
            Code: "COMP3005A",
          },
          Access: { CanAccess: true },
        },
        {
          OrgUnit: { Id: 999999, Name: "Archived Old Course", Code: "OLD1000" },
          Access: { CanAccess: false },
        },
      ],
      PagingInfo: { Bookmark: null, HasMoreItems: false },
    });

    expect(parsed.enrollments.length).toBe(1);
    const course = enrollmentToCourse(parsed.enrollments[0]!, 0, "carleton");
    expect(course.code).toBe("COMP 3005");
    expect(course.name).toBe("Database Management Systems");
    expect(course.term).toBe("Fall 2026");
  });

  it("trusts weights only in Weighted gradebooks and never guesses in Points gradebooks", () => {
    const weightedBook = parseBrightspaceGradebook(
      { GradingSystem: "Weighted" },
      [
        {
          Weight: 30,
          ExcludeFromFinalGrade: false,
          NumberOfLowestToDrop: 0,
          NumberOfHighestToDrop: 0,
          Grades: [
            { Id: 101, Weight: 50, IsBonus: false, ExcludeFromFinalGradeCalculation: false },
            { Id: 102, Weight: 50, IsBonus: false, ExcludeFromFinalGradeCalculation: false },
          ],
        },
      ],
    );
    const rows = [
      { GradeObjectType: 1, GradeObjectIdentifier: "101", WeightedDenominator: 50 },
      { GradeObjectType: 1, GradeObjectIdentifier: "102", WeightedDenominator: 50 },
    ];
    const weights = computeTrustedWeights(rows, weightedBook);
    expect(weights.get("101")).toBe(15);
    expect(weights.get("102")).toBe(15);

    const pointsBook = parseBrightspaceGradebook({ GradingSystem: "Points" }, null);
    expect(computeTrustedWeights(rows, pointsBook).size).toBe(0);
  });

  it("merges Brightspace assignments, grades, and announcements with archived sources", () => {
    const course = enrollmentToCourse(
      { orgId: "555", code: "SYSC 2310", name: "Digital Systems", term: "Fall 2026", canAccess: true },
      1,
      "carleton",
    );
    const payload = parseCourseBrightspacePayload({
      course,
      universityId: "carleton",
      timezone: "America/Toronto",
      observedAt: "2026-10-14T18:00:00.000Z",
      announcementsRaw: [
        { Id: 77, Title: "Lab 4 update", Body: { Html: "<p>Pre-lab due before lab.</p>" } },
      ],
      assignmentsRaw: [
        { Id: 10, Name: "Assignment 1_Place to Upload Your Complete Solution_F26", DueDate: "2026-10-20T03:59:00Z" },
      ],
      gradesRaw: [
        {
          GradeObjectType: 1,
          GradeObjectIdentifier: "20",
          GradeObjectName: "Assignment 1",
          PointsNumerator: 18,
          PointsDenominator: 20,
          DisplayedGrade: "90%",
        },
      ],
    });

    expect(payload.assessments.length).toBe(1);
    expect(payload.assessments[0]!.title).toBe("Assignment 1");
    expect(payload.assessments[0]!.score).toBe(90);
    expect(payload.assessments[0]!.state).toBe("graded");
    expect(payload.sources.length).toBe(3); // announcement + assignment + grade
  });
});
