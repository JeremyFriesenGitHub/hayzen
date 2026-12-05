import { describe, expect, it } from "vitest";
import {
  computeTrustedWeights,
  enrollmentToCourse,
  parseBrightspaceEnrollments,
  parseBrightspaceGradebook,
  parseBrightspaceSemesters,
  parseCourseBrightspacePayload,
  selectCurrentTermEnrollments,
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

  it("parses D2L OrgUnit.Type, IsActive, Semesters, and filters to current-term offerings only", () => {
    const raw = {
      Items: [
        {
          OrgUnit: {
            Id: 5001,
            Name: "CS 201 A Data Structures Fall 2026",
            Code: "CS201A_202630",
            Type: { Id: 3, Code: "Course Offering" },
          },
          Access: {
            CanAccess: true,
            IsActive: true,
            StartDate: "2026-09-01T04:00:00Z",
            EndDate: "2026-12-22T04:59:00Z",
          },
        },
        {
          OrgUnit: {
            Id: 2001,
            Name: "CS 201 B Data Structures Fall 2025",
            Code: "CS201B_202530",
            Type: { Id: 3, Code: "Course Offering" },
          },
          Access: {
            CanAccess: true,
            IsActive: true,
            StartDate: "2025-09-01T04:00:00Z",
            EndDate: null,
          },
        },
        {
          OrgUnit: {
            Id: 8801,
            Name: "Robotics Club Community Hub",
            Code: "CLUB_ROBO",
            Type: { Id: 3, Code: "Course Offering" },
          },
          Access: { CanAccess: true, IsActive: true },
        },
        {
          OrgUnit: {
            Id: 8802,
            Name: "MATH 210 B Linear Algebra Fall 2026",
            Code: "MATH210B_202630",
            Type: { Id: 3, Code: "Course Offering" },
          },
          Access: {
            CanAccess: true,
            IsActive: false,
            StartDate: "2026-09-01T04:00:00Z",
            EndDate: "2026-12-22T04:59:00Z",
          },
        },
      ],
      PagingInfo: { Bookmark: null, HasMoreItems: false },
    };

    const parsed = parseBrightspaceEnrollments(raw);
    expect(parsed.enrollments).toHaveLength(4);
    const current = selectCurrentTermEnrollments(parsed.enrollments, {
      now: new Date("2026-12-05T14:00:00-05:00"),
    });
    expect(current.map((e) => e.orgId)).toEqual(["5001"]);

    const semesters = parseBrightspaceSemesters({
      Items: [
        {
          OrgUnit: { Id: 901, Name: "Fall 2026", Code: "202630", Type: { Id: 5 } },
          Access: {
            CanAccess: true,
            IsActive: true,
            StartDate: "2026-09-01T00:00:00Z",
            EndDate: "2026-12-23T00:00:00Z",
          },
        },
      ],
      PagingInfo: { Bookmark: null, HasMoreItems: false },
    });
    expect(semesters).toHaveLength(1);
    expect(semesters[0]!.orgId).toBe("901");
  });

  it("marks closed or far-past unsubmitted Brightspace dropboxes and quizzes as missed, not overdue", () => {
    const course = enrollmentToCourse(
      { orgId: "700", code: "CS 201", name: "Data Structures", term: "Fall 2026", canAccess: true },
      0,
      "carleton",
    );
    const payload = parseCourseBrightspacePayload({
      course,
      universityId: "carleton",
      timezone: "America/Toronto",
      observedAt: "2026-12-05T19:00:00.000Z",
      assignmentsRaw: [
        // September lab with no submission -> missed
        {
          Id: 1,
          Name: "Lab 1",
          DueDate: "2026-09-20T03:59:00Z",
          Availability: { EndDate: "2026-09-22T03:59:00Z" },
        },
        // Due 2 days ago, late window still open -> stays upcoming (actionable overdue in Today)
        {
          Id: 2,
          Name: "Lab 5",
          DueDate: "2026-12-04T04:59:00Z",
          Availability: { EndDate: "2026-12-08T04:59:00Z" },
        },
        // September lab that WAS graded -> transitions cleanly to graded
        {
          Id: 3,
          Name: "Lab 2",
          DueDate: "2026-09-27T03:59:00Z",
          Availability: { EndDate: "2026-09-29T03:59:00Z" },
        },
      ],
      quizzesRaw: [
        {
          QuizId: 91,
          Name: "Quiz 1",
          IsActive: true,
          DueDate: "2026-10-01T03:59:00Z",
          EndDate: "2026-10-01T03:59:00Z",
        },
      ],
      gradesRaw: [
        {
          GradeObjectType: 1,
          GradeObjectIdentifier: "300",
          GradeObjectName: "Lab 2",
          PointsNumerator: 9,
          PointsDenominator: 10,
          DisplayedGrade: "90%",
        },
      ],
    });

    const byTitle = new Map(payload.assessments.map((a) => [a.title, a]));
    expect(byTitle.get("Lab 1")?.state).toBe("missed");
    expect(byTitle.get("Lab 1")?.submittable).toBe(false);
    expect(byTitle.get("Lab 1")?.closesAt?.date).toBe("2026-09-21");

    expect(byTitle.get("Lab 5")?.state).toBe("upcoming");
    expect(byTitle.get("Lab 5")?.submittable).toBe(true);

    expect(byTitle.get("Lab 2")?.state).toBe("graded");
    expect(byTitle.get("Lab 2")?.score).toBe(90);

    expect(byTitle.get("Quiz 1")?.state).toBe("missed");
    expect(byTitle.get("Quiz 1")?.submittable).toBe(false);
  });
});
