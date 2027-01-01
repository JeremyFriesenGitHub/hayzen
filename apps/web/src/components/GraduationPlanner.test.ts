import { getUniversity } from "@hayzen/core";
import { describe, expect, it } from "vitest";
import { firstDraftTerm, nextTerm } from "./GraduationPlanner";

describe("nextTerm", () => {
  it("seeds an undated planner with an editable next term, including year rollover", () => {
    const date = new Date(2026, 11, 29);
    expect(firstDraftTerm("Current Semester", undefined, date)).toBe("Winter 2027");
    expect(firstDraftTerm("Winter 2027", undefined, date)).toBe("Summer 2027");
    expect(firstDraftTerm("", ["Spring", "Summer", "Fall"], date)).toBe("Spring 2027");
  });
  const year = (university: string) => {
    const { semesters } = getUniversity(university);
    const labels = ["Fall 2026"];
    for (let i = 0; i < 3; i++) labels.push(nextTerm(labels.at(-1)!, semesters));
    return labels.slice(1);
  };

  it("suggests the semesters the school runs", () => {
    expect(year("carleton")).toEqual(["Winter 2027", "Summer 2027", "Fall 2027"]);
    expect(year("uiuc")).toEqual(["Spring 2027", "Summer 2027", "Fall 2027"]);
    expect(year("waterloo")).toEqual(["Winter 2027", "Spring 2027", "Fall 2027"]);
  });

  it("moves on from a term outside that list, and leaves an undated one blank", () => {
    expect(nextTerm("Spring 2027")).toBe("Summer 2027");
    expect(nextTerm("Winter 2027", ["Spring", "Summer", "Fall"])).toBe("Spring 2027");
    expect(nextTerm("Current Semester")).toBe("");
  });
});
