import { expect, it } from "vitest";
import { registrationGroups } from "./registrations";

it("previews the new term, promotes it by date and yields to matching SLATE courses", () => {
  const winter = { term: "Winter 2027", code: "TEST 12345", name: "Example" };
  const fall = { ...winter, term: "Fall 2026" };
  const groups = (date: string, courses: (typeof winter)[] = []) =>
    registrationGroups(
      [winter, fall, winter],
      courses,
      "Fall 2026",
      new Date(date + "T12:00:00Z"),
      "America/Toronto",
    );
  expect(groups("2026-12-15", [fall])).toMatchObject([{ upcoming: true, rows: [winter] }]);
  expect(groups("2027-01-15")).toMatchObject([{ upcoming: false, rows: [winter] }]);
  expect(groups("2027-01-15", [{ ...winter, code: "TEST12345" }])).toEqual([]);
  expect(groups("2027-05-15")).toEqual([]);
});
