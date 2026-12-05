import type {
  ClassMeeting,
  ClockTime,
  CourseId,
  DegreeAuditRequirement,
  DegreeAuditSummary,
  ExamEvent,
  ExamId,
  IsoDate,
  MeetingId,
  SourceId,
  StudentHold,
  StudentProfile,
  TranscriptCourse,
  Weekday,
} from "@hayzen/contracts";

/**
 * Pure, dependency-free parsers for Ellucian Banner Self-Service (SSB), Carleton exam schedules,
 * and CollegeSource uAchieve degree audits. Works identically in Node, Electron, and unit tests.
 */

const ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => ENTITY_MAP[m] ?? " ")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

const MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

/** Parses "Sep 09, 2026" or "DEC-12-2026" into YYYY-MM-DD. */
export function parseBannerDate(raw: string): IsoDate | undefined {
  const s = raw.trim();
  const dash = s.match(/^([A-Za-z]{3})-(\d{1,2})-(\d{4})$/);
  if (dash) {
    const m = MONTHS[dash[1]!.toLowerCase()];
    if (m) return `${dash[3]}-${m}-${dash[2]!.padStart(2, "0")}`;
  }
  const comma = s.match(/^([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})$/);
  if (comma) {
    const m = MONTHS[comma[1]!.toLowerCase()];
    if (m) return `${comma[3]}-${m}-${comma[2]!.padStart(2, "0")}`;
  }
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (iso) return iso[1];
  return undefined;
}

/** Parses "4:35 pm", "11:35 am", or "14:00" into 24-hour HH:MM. */
export function parseBannerClockTime(raw: string): ClockTime | undefined {
  const s = raw.trim().toLowerCase();
  const m12 = s.match(/^(\d{1,2}):(\d{2})\s*(am|pm)$/);
  if (m12) {
    let h = Number(m12[1]);
    const min = Number(m12[2]);
    const ap = m12[3];
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  }
  const m24 = s.match(/^(\d{1,2}):(\d{2})$/);
  if (m24) {
    return `${m24[1]!.padStart(2, "0")}:${m24[2]}`;
  }
  return undefined;
}

const DAY_CHAR_MAP: Record<string, Weekday> = {
  M: "Mon",
  T: "Tue",
  W: "Wed",
  R: "Thu",
  F: "Fri",
  S: "Sat",
  U: "Sun",
};

export function expandBannerDays(daysStr: string): Weekday[] {
  const out: Weekday[] = [];
  for (const ch of daysStr.toUpperCase()) {
    const d = DAY_CHAR_MAP[ch];
    if (d && !out.includes(d)) out.push(d);
  }
  return out;
}

function mapScheduleKind(raw: string): ClassMeeting["kind"] {
  const s = raw.toLowerCase();
  if (s.includes("lab")) return "Lab";
  if (s.includes("tut") || s.includes("pas") || s.includes("disc")) return "Tutorial";
  if (s.includes("sem")) return "Seminar";
  if (s.includes("office")) return "OfficeHours";
  return "Lecture";
}

function extractTables(html: string): string[] {
  const out: string[] = [];
  const re = /<table\b[^>]*>[\s\S]*?<\/table>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) out.push(m[0]);
  return out;
}

function extractRows(tableHtml: string): Array<Array<{ tag: "th" | "td"; cls: string; text: string }>> {
  const rows: Array<Array<{ tag: "th" | "td"; cls: string; text: string }>> = [];
  const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let tr: RegExpExecArray | null;
  while ((tr = trRe.exec(tableHtml)) !== null) {
    const cells: Array<{ tag: "th" | "td"; cls: string; text: string }> = [];
    const cellRe = /<(th|td)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
    let c: RegExpExecArray | null;
    while ((c = cellRe.exec(tr[1]!)) !== null) {
      const clsMatch = c[2]!.match(/class\s*=\s*["']([^"']*)["']/i);
      cells.push({
        tag: c[1]!.toLowerCase() as "th" | "td",
        cls: clsMatch ? clsMatch[1]! : "",
        text: stripHtml(c[3]!),
      });
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

/** Detects whether a Banner HTML response is a session-expired logout bounce (never follow it!). */
export function isBannerSessionExpired(html: string): boolean {
  return /twbkwbis\.p_idm_logout|wsignout1\.0|Session timeout occurred|User Login/i.test(html);
}

/** Extracts term `<option value="202630">Fall 2026 ...</option>` lists from Banner term selectors. */
export function parseBannerTermOptions(html: string): Array<{ code: string; label: string }> {
  const out: Array<{ code: string; label: string }> = [];
  const selectMatch = html.match(/<select\b[^>]*name\s*=\s*["']term_in["'][^>]*>([\s\S]*?)<\/select>/i);
  const scope = selectMatch ? selectMatch[1]! : html;
  const optRe = /<option\b[^>]*value\s*=\s*["'](\d{6})["'][^>]*>([\s\S]*?)<\/option>/gi;
  let m: RegExpExecArray | null;
  while ((m = optRe.exec(scope)) !== null) {
    const code = m[1]!;
    const label = stripHtml(m[2]!);
    if (!out.some((x) => x.code === code)) out.push({ code, label });
  }
  return out;
}

export interface ParsedBannerCourseDetail {
  readonly courseCode: string;
  readonly section: string;
  readonly title: string;
  readonly crn: string;
  readonly termLabel: string;
  readonly instructor?: string;
  readonly credits: number;
  readonly status: string;
  readonly meetings: ReadonlyArray<ClassMeeting>;
}

/**
 * Parses Ellucian Banner `bwskfshd.P_CrseSchdDetl` (Student Detail Schedule).
 * Pairs each course metadata table with its immediately following "Scheduled Meeting Times" table.
 */
export function parseBannerDetailSchedule(
  html: string,
  courseIdLookup?: (courseCode: string) => CourseId,
): ParsedBannerCourseDetail[] {
  const tables = extractTables(html);
  const results: ParsedBannerCourseDetail[] = [];

  for (let i = 0; i < tables.length; i++) {
    const tbl = tables[i]!;
    if (!/datadisplaytable/i.test(tbl)) continue;
    const rows = extractRows(tbl);
    const titleCell = rows[0]?.[0];
    if (!titleCell || !/ddtitle/i.test(titleCell.cls)) continue;

    // Format: "Programming and Data Management - ECOR 1031 - A"
    const headerMatch = titleCell.text.match(/^(.+?)\s+-\s+([A-Z]{2,5}\s*\d{3,4}[A-Z]?)\s+-\s+([A-Z0-9]+)$/i);
    const title = headerMatch ? headerMatch[1]!.trim() : titleCell.text;
    const courseCode = headerMatch
      ? headerMatch[2]!.replace(/\s+/g, " ").toUpperCase()
      : titleCell.text.slice(0, 20);
    const section = headerMatch ? headerMatch[3]!.toUpperCase() : "";

    const meta = new Map<string, string>();
    for (const r of rows.slice(1)) {
      if (r.length >= 2) {
        meta.set(r[0]!.text.replace(/:$/, "").toLowerCase(), r[1]!.text);
      }
    }

    const crn = meta.get("crn") ?? "";
    const termLabel = meta.get("associated term") ?? "";
    const instructor = meta.get("assigned instructor") || undefined;
    const credits = Number.parseFloat(meta.get("credits") ?? "0") || 0;
    const status = meta.get("status") ?? "";
    const courseId =
      courseIdLookup?.(courseCode) ??
      (`course_banner_${courseCode.toLowerCase().replace(/[^a-z0-9]+/g, "")}` as CourseId);

    const meetings: ClassMeeting[] = [];
    const nextTbl = tables[i + 1];
    if (nextTbl && /Scheduled Meeting Times/i.test(nextTbl)) {
      const mRows = extractRows(nextTbl);
      const headerRow = mRows[0]?.map((c) => c.text.toLowerCase()) ?? [];
      const col = (name: string) => headerRow.findIndex((h) => h.includes(name));
      const timeIdx = col("time");
      const daysIdx = col("days");
      const whereIdx = col("where");
      const rangeIdx = col("date range");
      const schedIdx = col("schedule type");
      const instrIdx = col("instructor");

      for (const r of mRows.slice(1)) {
        if (r.length < 4) continue;
        const timeText = timeIdx >= 0 ? (r[timeIdx]?.text ?? "") : "";
        const daysText = daysIdx >= 0 ? (r[daysIdx]?.text ?? "") : "";
        const whereText = whereIdx >= 0 ? (r[whereIdx]?.text ?? "") : "";
        const rangeText = rangeIdx >= 0 ? (r[rangeIdx]?.text ?? "") : "";
        const schedText = schedIdx >= 0 ? (r[schedIdx]?.text ?? "Lecture") : "Lecture";
        const rowInstr = instrIdx >= 0 ? (r[instrIdx]?.text ?? "").replace(/\s*\(P\)\s*$/i, "").trim() : "";

        const [rawStart, rawEnd] = timeText.split(/\s*-\s*/);
        const startTime = rawStart ? parseBannerClockTime(rawStart) : undefined;
        const endTime = rawEnd ? parseBannerClockTime(rawEnd) : undefined;
        const days = expandBannerDays(daysText);
        if (!startTime || !endTime || days.length === 0) continue;

        const [rawFrom, rawTo] = rangeText.split(/\s*-\s*/);
        const startDate = rawFrom ? parseBannerDate(rawFrom) : undefined;
        const endDate = rawTo ? parseBannerDate(rawTo) : undefined;
        const kind = mapScheduleKind(schedText);
        const location = whereText && !/^tba$/i.test(whereText) ? whereText : undefined;
        const meetingInstr = rowInstr || instructor;

        for (const day of days) {
          meetings.push({
            id: `mtg_${crn || courseCode.replace(/\s+/g, "")}_${day}_${startTime.replace(":", "")}` as MeetingId,
            courseId,
            courseCode,
            ...(section ? { section } : {}),
            ...(crn ? { crn } : {}),
            ...(meetingInstr ? { instructor: meetingInstr } : {}),
            kind,
            day,
            startTime,
            endTime,
            ...(location ? { location } : {}),
            ...(startDate ? { startDate } : {}),
            ...(endDate ? { endDate } : {}),
          });
        }
      }
      i += 1;
    }

    results.push({
      courseCode,
      section,
      title,
      crn,
      termLabel,
      ...(instructor ? { instructor } : {}),
      credits,
      status,
      meetings,
    });
  }

  return results;
}

/**
 * Parses Carleton's `pkg_exam_class_list.p_exam_list` HTML table.
 * Columns: #, Reg Term, CRN #, Course, Section, Title, Exam Type, Exam Start Date,
 * Exam Start Time, Exam End Date, Exam End Time, Exam Duration (mins), Exam Availability,
 * Bldg/Rm, Row(s), Alternate Schedule/Type.
 */
export function parseCarletonExamSchedule(
  html: string,
  opts?: {
    readonly sourceId?: SourceId;
    readonly courseIdLookup?: (courseCode: string) => CourseId | undefined;
  },
): ExamEvent[] {
  const tables = extractTables(html);
  const exams: ExamEvent[] = [];

  for (const tbl of tables) {
    const rows = extractRows(tbl);
    const headerRow = rows[0];
    if (!headerRow) continue;
    const headers = headerRow.map((c) => c.text.toLowerCase());
    if (!headers.some((h) => h.includes("exam start date"))) continue;

    const col = (needle: string) => headers.findIndex((h) => h.includes(needle));
    const iTerm = col("reg term");
    const iCrn = col("crn");
    const iCourse = headers.findIndex((h) => h === "course");
    const iSec = col("section");
    const iTitle = col("title");
    const iType = col("exam type");
    const iDate = col("exam start date");
    const iStart = col("exam start time");
    const iEnd = col("exam end time");
    const iDur = col("duration");
    const iAvail = col("availability");
    const iLoc = col("bldg");
    const iRows = col("row");
    const iAlt = col("alternate");

    for (const r of rows.slice(1)) {
      const get = (idx: number) => (idx >= 0 ? (r[idx]?.text ?? "").trim() : "");
      const rawCourse = get(iCourse);
      const rawDate = get(iDate);
      const date = parseBannerDate(rawDate);
      const startTime = parseBannerClockTime(get(iStart));
      const endTime = parseBannerClockTime(get(iEnd));
      if (!rawCourse || !date || !startTime || !endTime) continue;

      // Normalize "ECOR1031" -> "ECOR 1031"
      const courseCode = rawCourse.replace(/^([A-Z]{2,5})(\d{3,4}[A-Z]?)$/i, "$1 $2").toUpperCase();
      const crn = get(iCrn) || undefined;
      const termCode = get(iTerm) || undefined;
      const section = get(iSec) || undefined;
      const title = get(iTitle) || `${courseCode} Final Exam`;
      const rawType = get(iType).toLowerCase();
      const examType: ExamEvent["examType"] = rawType.includes("midterm")
        ? "Midterm"
        : rawType.includes("defer")
          ? "Deferred"
          : rawType.includes("final")
            ? "Final"
            : "Other";
      const dur = Number.parseInt(get(iDur), 10);
      const availability = get(iAvail) || undefined;
      const loc = get(iLoc) || undefined;
      const seatRows = get(iRows) || undefined;
      const delivery: ExamEvent["delivery"] =
        loc && /on\s*line/i.test(loc)
          ? "online"
          : !loc || /^tba$/i.test(loc)
            ? "tba"
            : "in_person";
      const alternate = /^yes$/i.test(get(iAlt));
      const courseId = opts?.courseIdLookup?.(courseCode);

      exams.push({
        id: `exam_${termCode ?? "cur"}_${crn ?? courseCode.replace(/\s+/g, "")}_${date}` as ExamId,
        ...(courseId ? { courseId } : {}),
        courseCode,
        ...(section ? { section } : {}),
        title,
        ...(crn ? { crn } : {}),
        ...(termCode ? { termCode } : {}),
        examType,
        date,
        startTime,
        endTime,
        ...(Number.isFinite(dur) && dur > 0 ? { durationMinutes: dur } : {}),
        ...(availability ? { availability } : {}),
        ...(loc ? { location: loc } : {}),
        ...(seatRows ? { rows: seatRows } : {}),
        delivery,
        alternate,
        sourceIds: opts?.sourceId ? [opts.sourceId] : [],
      });
    }
  }

  return exams;
}

/** Parses Ellucian Banner `bwskogrd.P_ViewGrde` (Final Grades + Student Curriculum Information). */
export function parseBannerFinalGrades(
  html: string,
  termCode: string,
  termLabel: string,
): { readonly profile: Partial<StudentProfile>; readonly courses: TranscriptCourse[] } {
  const tables = extractTables(html);
  const profile: Record<string, string> = {};
  const courses: TranscriptCourse[] = [];

  for (const tbl of tables) {
    if (!/datadisplaytable/i.test(tbl)) continue;
    const rows = extractRows(tbl);
    if (/Student Information|curriculum information/i.test(tbl)) {
      for (const r of rows) {
        if (r.length >= 2) {
          const key = r[0]!.text.replace(/:$/, "").toLowerCase();
          const val = r[1]!.text.trim();
          if (val) profile[key] = val;
        }
      }
      continue;
    }

    const headerRow = rows[0];
    if (!headerRow) continue;
    const headers = headerRow.map((c) => c.text.toLowerCase());
    if (!headers.includes("final grade") || !headers.includes("subject")) continue;

    const col = (needle: string) => headers.findIndex((h) => h.includes(needle));
    const iCrn = col("crn");
    const iSubj = col("subject");
    const iNum = headers.findIndex((h) => h === "course");
    const iSec = col("section");
    const iTitle = col("course title");
    const iGrade = col("final grade");
    const iAtt = col("attempted");
    const iEarn = col("earned");
    const iGpaH = col("gpa hours");
    const iQp = col("quality points");

    for (const r of rows.slice(1)) {
      const get = (idx: number) => (idx >= 0 ? (r[idx]?.text ?? "").trim() : "");
      const subj = get(iSubj);
      const num = get(iNum);
      const finalGrade = get(iGrade);
      if (!subj || !num || !finalGrade) continue;

      const courseCode = `${subj} ${num}`.replace(/\s+/g, " ").toUpperCase();
      const crn = get(iCrn) || undefined;
      const section = get(iSec) || undefined;
      const title = get(iTitle) || courseCode;

      courses.push({
        termCode,
        termLabel,
        ...(crn ? { crn } : {}),
        courseCode,
        ...(section ? { section } : {}),
        title,
        finalGrade,
        attemptedCredits: Number.parseFloat(get(iAtt)) || 0,
        earnedCredits: Number.parseFloat(get(iEarn)) || 0,
        gpaHours: Number.parseFloat(get(iGpaH)) || 0,
        qualityPoints: Number.parseFloat(get(iQp)) || 0,
      });
    }
  }

  return {
    profile: {
      ...(profile["program"] ? { program: profile["program"] } : {}),
      ...(profile["level"] ? { level: profile["level"] } : {}),
      ...(profile["major"] ? { major: profile["major"] } : {}),
      ...(profile["concentration"] ? { concentration: profile["concentration"] } : {}),
      ...(profile["college"] ? { college: profile["college"] } : {}),
      ...(profile["campus"] ? { campus: profile["campus"] } : {}),
      ...(profile["admit term"] ? { admitTerm: profile["admit term"] } : {}),
      ...(profile["catalog term"] ? { catalogTerm: profile["catalog term"] } : {}),
      ...(profile["academic standing"] ? { academicStanding: profile["academic standing"] } : {}),
    },
    courses,
  };
}

/** Parses Ellucian Banner `bwskrsta.P_RegsStatusDisp` (Time-Ticket + Curriculum). */
export function parseBannerRegStatus(html: string): Partial<StudentProfile> {
  const tables = extractTables(html);
  const kv: Record<string, string> = {};
  const windows: Array<{ from: string; beginTime: string }> = [];

  for (const tbl of tables) {
    if (!/datadisplaytable/i.test(tbl)) continue;
    const rows = extractRows(tbl);
    const headers = rows[0]?.map((c) => c.text.toLowerCase()) ?? [];
    if (headers.includes("from") && headers.some((h) => h.includes("begin time"))) {
      for (const r of rows.slice(1)) {
        if (r.length >= 2 && r[0]!.text && r[1]!.text) {
          windows.push({ from: r[0]!.text, beginTime: r[1]!.text });
        }
      }
      continue;
    }
    if (/Curriculum Information/i.test(tbl)) {
      for (const r of rows) {
        if (r.length >= 2) {
          const key = r[0]!.text.replace(/:$/, "").toLowerCase();
          const val = r[1]!.text.trim();
          if (val) kv[key] = val;
        }
      }
    }
  }

  return {
    ...(kv["program"] ? { program: kv["program"] } : {}),
    ...(kv["level"] ? { level: kv["level"] } : {}),
    ...(kv["major"] ? { major: kv["major"] } : {}),
    ...(kv["concentration"] ? { concentration: kv["concentration"] } : {}),
    ...(kv["college"] ? { college: kv["college"] } : {}),
    ...(kv["campus"] ? { campus: kv["campus"] } : {}),
    ...(kv["admit term"] ? { admitTerm: kv["admit term"] } : {}),
    ...(kv["catalog term"] ? { catalogTerm: kv["catalog term"] } : {}),
    ...(windows.length > 0 ? { registrationWindows: windows } : {}),
  };
}

/** Parses Ellucian Banner `bwskoacc.P_ViewHold` (Administrative Holds). */
export function parseBannerHolds(html: string): StudentHold[] {
  if (/no administrative holds|no holds exist/i.test(html)) return [];
  const tables = extractTables(html);
  const holds: StudentHold[] = [];
  for (const tbl of tables) {
    if (!/datadisplaytable/i.test(tbl)) continue;
    const rows = extractRows(tbl);
    const headers = rows[0]?.map((c) => c.text.toLowerCase()) ?? [];
    if (!headers.some((h) => h.includes("hold type"))) continue;
    const col = (needle: string) => headers.findIndex((h) => h.includes(needle));
    const iType = col("hold type");
    const iFrom = col("from");
    const iTo = col("to");
    const iReason = col("reason");
    const iOrig = col("originator");
    const iProc = col("processes");

    rows.slice(1).forEach((r, idx) => {
      const get = (i: number) => (i >= 0 ? (r[i]?.text ?? "").trim() : "");
      const holdType = get(iType);
      if (!holdType) return;
      const reason = get(iReason);
      const fromDate = get(iFrom) || undefined;
      const toDate = get(iTo) || undefined;
      const originator = get(iOrig) || undefined;
      const proc = get(iProc).toLowerCase();
      holds.push({
        id: `hold_${idx}_${holdType.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
        holdType,
        reason,
        ...(fromDate ? { fromDate } : {}),
        ...(toDate ? { toDate } : {}),
        ...(originator ? { originator } : {}),
        blocksRegistration: proc ? proc.includes("registration") : true,
      });
    });
  }
  return holds;
}

/** Finds the most recent completed audit link on uAchieve `/selfservice/audit/list.html`. */
export function parseUAchieveLatestAuditLink(html: string): string | null {
  const m = html.match(/href\s*=\s*["']([^"']*read\.html[^"']*)["']/i);
  return m ? m[1]!.replace(/&amp;/g, "&") : null;
}

/** Parses CollegeSource uAchieve HTML audit (`read.html`) into structured degree requirements. */
export function parseUAchieveAuditHtml(html: string, sourceId?: SourceId): DegreeAuditSummary {
  const text = stripHtml(html);
  const programMatch = html.match(/class=["'][^"']*auditProgramName[^"']*["'][^>]*>([\s\S]*?)<\//i);
  const catMatch = text.match(/Catalog\s+Year[:\s]+([0-9A-Za-z -]{4,20})/i);
  const overallGpaMatch = text.match(/Overall\s+CGPA[:\s]+(\d+\.\d{1,3})/i) ?? text.match(/GPA[:\s]+(\d+\.\d{1,3})/i);
  const majorGpaMatch = text.match(/Major\s+CGPA[:\s]+(\d+\.\d{1,3})/i);
  const earnedMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:credits?\s+)?earned/i);
  const reqCreditsMatch = text.match(/(\d+(?:\.\d+)?)\s*credits?\s+required/i);

  const requirements: DegreeAuditRequirement[] = [];
  const reqRe = /<div\b[^>]*class=["'][^"']*requirement\b([^"']*)["'][^>]*>([\s\S]*?)(?=<div\b[^>]*class=["'][^"']*requirement\b|<\/body>|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = reqRe.exec(html)) !== null && requirements.length < 40) {
    const cls = m[1]!.toLowerCase();
    const chunk = m[2]!;
    const titleM = chunk.match(/class=["'][^"']*reqTitle[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|span|h\d)>/i);
    const title = titleM ? stripHtml(titleM[1]!).slice(0, 180) : "";
    if (!title) continue;

    const status: DegreeAuditRequirement["status"] =
      cls.includes("statusok") || cls.includes("complete")
        ? "complete"
        : cls.includes("statusip") || cls.includes("inprogress")
          ? "in_progress"
          : "incomplete";

    const needsM = chunk.match(/NEEDS[:\s]+([^<\n]{2,120})/i);
    const summary = needsM ? stripHtml(needsM[0]).slice(0, 200) : undefined;
    const courseMatches = chunk.match(/\b[A-Z]{3,4}\s?\d{4}[A-Z]?\b/g) ?? [];
    const remainingCourses = status === "complete" ? [] : [...new Set(courseMatches)].slice(0, 12);

    requirements.push({
      title,
      status,
      ...(summary ? { summary } : {}),
      remainingCourses,
    });
  }

  return {
    ...(programMatch ? { program: stripHtml(programMatch[1]!) } : {}),
    ...(catMatch ? { catalogYear: catMatch[1]!.trim() } : {}),
    runDate: new Date().toISOString().slice(0, 10),
    ...(overallGpaMatch ? { overallGpa: Number.parseFloat(overallGpaMatch[1]!) } : {}),
    ...(majorGpaMatch ? { majorGpa: Number.parseFloat(majorGpaMatch[1]!) } : {}),
    ...(earnedMatch ? { earnedCredits: Number.parseFloat(earnedMatch[1]!) } : {}),
    ...(reqCreditsMatch ? { requiredCredits: Number.parseFloat(reqCreditsMatch[1]!) } : {}),
    requirements,
    ...(sourceId ? { sourceId } : {}),
  };
}
