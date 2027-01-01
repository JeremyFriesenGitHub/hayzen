import type { SemesterView } from "@hayzen/contracts";
import {
  classifyTermRelativeToDate,
  normalizeCourseCode,
  parseAcademicTerm,
  plannerTerm,
} from "@hayzen/core";

type Registration = NonNullable<SemesterView["registrations"]>[number];

/** Show a portal registration until the LMS supplies that course in the same term. */
export function registrationGroups(
  registrations: readonly Registration[],
  courses: readonly { code: string; term: string }[],
  activeLabel: string,
  now: Date,
  timezone: string,
) {
  const groups = new Map<
    string,
    { label: string; upcoming: boolean; order: number; rows: Registration[] }
  >();
  const seen = new Set(
    courses.map((course) => {
      const label = parseAcademicTerm(course.term)?.label ?? parseAcademicTerm(activeLabel)?.label;
      return label + ":" + normalizeCourseCode(course.code);
    }),
  );
  for (const registration of registrations) {
    const term = parseAcademicTerm(registration.term);
    if (!term) continue;
    const state = classifyTermRelativeToDate(term, now, timezone, false);
    const key = term.label + ":" + normalizeCourseCode(registration.code);
    if (state === "past" || seen.has(key)) continue;
    seen.add(key);
    const group = groups.get(term.label) ?? {
      label: term.label,
      upcoming: state === "future",
      order: plannerTerm(term.label)?.order ?? 0,
      rows: [] as Registration[],
    };
    group.rows.push(registration);
    groups.set(term.label, group);
  }
  return [...groups.values()].sort((a, b) => a.order - b.order);
}
