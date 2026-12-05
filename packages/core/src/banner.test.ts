import { describe, expect, it } from "vitest";
import {
  parseBannerDetailSchedule,
  parseBannerFinalGrades,
  parseBannerHolds,
  parseBannerTermOptions,
  parseCarletonExamSchedule,
  parseUAchieveAuditHtml,
} from "./banner.js";
import { computeCgpaSummary, findFreeStudySlots, simulateCgpa } from "./cgpa.js";
import { listUniversitySummaries } from "./universities.js";

describe("Banner SSB & Carleton parsers", () => {
  it("parses term selector options", () => {
    const html = `<select name="term_in"><option value="202710">Winter 2027</option><option value="202630">Fall 2026</option></select>`;
    expect(parseBannerTermOptions(html)).toEqual([
      { code: "202710", label: "Winter 2027" },
      { code: "202630", label: "Fall 2026" },
    ]);
  });

  it("parses Banner detailed schedule into structured courses and expanded weekly meetings", () => {
    const html = `
      <table class="datadisplaytable">
        <tr><th class="ddtitle">Programming and Data Management - ECOR 1031 - A</th></tr>
        <tr><th class="ddlabel">Associated Term:</th><td class="dddefault">Fall 2026</td></tr>
        <tr><th class="ddlabel">CRN:</th><td class="dddefault">31467</td></tr>
        <tr><th class="ddlabel">Status:</th><td class="dddefault">Registered</td></tr>
        <tr><th class="ddlabel">Assigned Instructor:</th><td class="dddefault">Prof. Example</td></tr>
        <tr><th class="ddlabel">Credits:</th><td class="dddefault">0.500</td></tr>
      </table>
      <table class="datadisplaytable">
        <caption>Scheduled Meeting Times</caption>
        <tr><th>Type</th><th>Time</th><th>Days</th><th>Where</th><th>Date Range</th><th>Schedule Type</th><th>Instructors</th></tr>
        <tr><td>Class</td><td>4:35 pm - 5:55 pm</td><td>TR</td><td>Southam Hall KM-TH</td><td>Sep 09, 2026 - Dec 11, 2026</td><td>Lecture</td><td>Prof. Example (P)</td></tr>
      </table>
    `;
    const parsed = parseBannerDetailSchedule(html);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.courseCode).toBe("ECOR 1031");
    expect(parsed[0]!.crn).toBe("31467");
    expect(parsed[0]!.meetings).toHaveLength(2);
    expect(parsed[0]!.meetings.map((m) => m.day)).toEqual(["Tue", "Thu"]);
    expect(parsed[0]!.meetings[0]!.startTime).toBe("16:35");
    expect(parsed[0]!.meetings[0]!.endTime).toBe("17:55");
    expect(parsed[0]!.meetings[0]!.location).toBe("Southam Hall KM-TH");
    expect(parsed[0]!.meetings[0]!.startDate).toBe("2026-09-09");
  });

  it("parses Carleton exam schedule including building and seat rows", () => {
    const html = `
      <table>
        <tr>
          <th></th><th>Reg Term</th><th>CRN #</th><th>Course</th><th>Section</th><th>Title</th>
          <th>Exam Type</th><th>Exam Start Date</th><th>Exam Start Time</th><th>Exam End Date</th>
          <th>Exam End Time</th><th>Exam Duration (mins)</th><th>Exam Availability</th>
          <th>Bldg/Rm</th><th>Row(s)</th><th>Alternate Schedule/Type</th>
        </tr>
        <tr>
          <td>1</td><td>202630</td><td>31467</td><td>ECOR1031</td><td>A</td><td>Programming &amp; Data</td>
          <td>Final</td><td>DEC-12-2026</td><td>14:00</td><td>DEC-12-2026</td>
          <td>17:00</td><td>180</td><td>Fixed Duration</td><td>AH</td><td>7-29</td><td>No</td>
        </tr>
      </table>
    `;
    const exams = parseCarletonExamSchedule(html);
    expect(exams).toHaveLength(1);
    expect(exams[0]).toMatchObject({
      courseCode: "ECOR 1031",
      date: "2026-12-12",
      startTime: "14:00",
      endTime: "17:00",
      durationMinutes: 180,
      location: "AH",
      rows: "7-29",
      delivery: "in_person",
    });
  });

  it("parses Banner final grades and computes deterministic CGPA & projection", () => {
    const html = `
      <table class="datadisplaytable">
        <caption>Student Information</caption>
        <tr><th>Program:</th><td>Bachelor of Engineering</td></tr>
        <tr><th>Major:</th><td>Software Engineering</td></tr>
        <tr><th>Academic Standing:</th><td>Good Standing</td></tr>
      </table>
      <table class="datadisplaytable">
        <tr><th>CRN</th><th>Subject</th><th>Course</th><th>Section</th><th>Course Title</th><th>Campus</th><th>Final Grade</th><th>Attempted</th><th>Earned</th><th>GPA Hours</th><th>Quality Points</th></tr>
        <tr><td>11111</td><td>COMP</td><td>1405</td><td>A</td><td>Intro CS</td><td>Main</td><td>A</td><td>0.5</td><td>0.5</td><td>0.5</td><td>5.5</td></tr>
        <tr><td>22222</td><td>MATH</td><td>1004</td><td>B</td><td>Calculus I</td><td>Main</td><td>B+</td><td>0.5</td><td>0.5</td><td>0.5</td><td>4.5</td></tr>
      </table>
    `;
    const parsed = parseBannerFinalGrades(html, "202610", "Winter 2026");
    expect(parsed.profile.major).toBe("Software Engineering");
    expect(parsed.courses).toHaveLength(2);

    const cgpa = computeCgpaSummary(parsed.courses, "carleton");
    expect(cgpa.cumulativeGpa).toBe(10);
    expect(cgpa.totalEarnedCredits).toBe(1);

    const sim = simulateCgpa(parsed.courses, [{ credits: 0.5, expectedGrade: "A+" }], "carleton");
    expect(sim.projectedGpa).toBe(10.67);
    expect(sim.delta).toBe(0.67);
  });

  it("finds free study slots around real class meetings", () => {
    const html = `
      <table class="datadisplaytable">
        <tr><th class="ddtitle">Calculus - MATH 1005 - D</th></tr>
        <tr><th class="ddlabel">CRN:</th><td class="dddefault">33131</td></tr>
      </table>
      <table class="datadisplaytable">
        <caption>Scheduled Meeting Times</caption>
        <tr><th>Type</th><th>Time</th><th>Days</th><th>Where</th><th>Date Range</th><th>Schedule Type</th><th>Instructors</th></tr>
        <tr><td>Class</td><td>10:00 am - 11:30 am</td><td>M</td><td>AT 301</td><td>Sep 09, 2026 - Dec 11, 2026</td><td>Lecture</td><td>Prof</td></tr>
      </table>
    `;
    const meetings = parseBannerDetailSchedule(html)[0]!.meetings;
    const slots = findFreeStudySlots(meetings, { days: ["Mon"], dayStart: "08:30", dayEnd: "17:00" });
    expect(slots).toEqual([
      { day: "Mon", startTime: "08:30", endTime: "09:45", durationMinutes: 75 },
      { day: "Mon", startTime: "11:45", endTime: "17:00", durationMinutes: 315 },
    ]);
  });

  it("handles empty Banner holds and uAchieve audit requirements", () => {
    expect(parseBannerHolds("<p>No administrative holds exist on your record.</p>")).toEqual([]);
    const auditHtml = `
      <div class="auditProgramName">B.Eng. Software Engineering</div>
      <div>Overall CGPA: 10.45 Major CGPA: 10.80 12.0 credits earned 20.0 credits required</div>
      <div class="requirement statusOK"><div class="reqTitle">First Year Core</div></div>
      <div class="requirement statusNO"><div class="reqTitle">Complementary Studies</div><div>NEEDS: 1.0 credit (ECOR 3800)</div></div>
    `;
    const audit = parseUAchieveAuditHtml(auditHtml);
    expect(audit.overallGpa).toBe(10.45);
    expect(audit.requirements).toHaveLength(2);
    expect(audit.requirements[0]!.status).toBe("complete");
    expect(audit.requirements[1]!.remainingCourses).toContain("ECOR 3800");
    expect(listUniversitySummaries().find((u) => u.id === "carleton")?.capabilities.singleSso).toBe(true);
  });
});
