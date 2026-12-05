import type { UniversityId } from "@hayzen/contracts";

export interface UniversityProfile {
  readonly id: UniversityId;
  readonly name: string;
  readonly shortName: string;
  readonly domain: string;
  readonly brightspaceOrigin: string;
  readonly portalName: string;
  readonly portalUrl: string;
  readonly gpaMaximum: number;
  readonly courseExample: string;
  readonly letterGrades: ReadonlyArray<readonly [string, number]>;
}

export const UNIVERSITIES: Readonly<Record<UniversityId, UniversityProfile>> = {
  carleton: {
    id: "carleton",
    name: "Carleton University",
    shortName: "Carleton",
    domain: "carleton.ca",
    brightspaceOrigin: "https://brightspace.carleton.ca",
    portalName: "Carleton Central",
    portalUrl: "https://central.carleton.ca/",
    gpaMaximum: 12,
    courseExample: "COMP 3005",
    letterGrades: [
      ["A+", 90],
      ["A", 85],
      ["A-", 80],
      ["B+", 77],
      ["B", 73],
      ["B-", 70],
      ["C+", 67],
      ["C", 63],
      ["C-", 60],
      ["D+", 57],
      ["D", 53],
      ["D-", 50],
    ],
  },
  uottawa: {
    id: "uottawa",
    name: "University of Ottawa",
    shortName: "uOttawa",
    domain: "uottawa.ca",
    brightspaceOrigin: "https://uottawa.brightspace.com",
    portalName: "uoZone",
    portalUrl: "https://uozone2.uottawa.ca/",
    gpaMaximum: 10,
    courseExample: "ITI 1120",
    letterGrades: [
      ["A+", 90],
      ["A", 85],
      ["A-", 80],
      ["B+", 75],
      ["B", 70],
      ["C+", 65],
      ["C", 60],
      ["D+", 55],
      ["D", 50],
      ["E", 40],
    ],
  },
};

export function universityLetterGrade(
  percent: number | null,
  universityId: UniversityId = "carleton",
  finalRounding = false,
): string {
  if (percent === null || !Number.isFinite(percent)) return "—";
  const value = finalRounding && universityId === "uottawa" ? Math.round(percent) : percent;
  const match = UNIVERSITIES[universityId].letterGrades.find(([, min]) => value >= min);
  return match ? match[0] : "F";
}

export function isBrightspaceHomeUrl(url: string, universityId: UniversityId): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === UNIVERSITIES[universityId].brightspaceOrigin &&
      /^\/d2l\/home(?:\/\d+)?\/?$/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}
