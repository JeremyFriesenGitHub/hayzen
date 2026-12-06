import { buildSemesterIcs } from "@hayzen/core";
import { useCallback } from "react";
import { downloadText } from "~/lib/download";
import { toast } from "~/lib/toast";
import { useHayzen } from "~/state/store";

/**
 * Downloads the semester as an .ics file: weekly classes, upcoming exams and open deadlines.
 * Importing it again updates the same events (stable UIDs) instead of duplicating them.
 * Null while there is nothing to put on a calendar.
 */
export function useCalendarExportOptional(): (() => void) | null {
  const { semester, settings } = useHayzen();
  const tz = settings?.timezone ?? "America/Toronto";
  const run = useCallback(() => {
    if (!semester) return;
    const ics = buildSemesterIcs(semester, { now: new Date(), tz });
    const slug = (semester.termLabel || "semester").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    downloadText(`hayzen-${slug || "semester"}.ics`, ics, "text/calendar");
    toast({ message: "Calendar file saved. Open it, or import it in Google Calendar under Settings → Import & export." });
  }, [semester, tz]);
  const hasAnything = Boolean(semester && (semester.meetings.length > 0 || (semester.exams ?? []).length > 0 || semester.assessments.some((a) => a.due)));
  return hasAnything ? run : null;
}
