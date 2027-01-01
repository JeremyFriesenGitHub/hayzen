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
import { parseBannerClockTime } from "./banner.js";
import { countsInAverage, finalGradePoints, isFailingGrade } from "./cgpa.js";
import { escapeRegExp } from "./clean.js";
import { MCMASTER_COURSE_PATTERN } from "./courses.js";
import { elementBlocks, removeElementBlocks, stripHtml, validateIsoDate } from "./html-text.js";
import { diffCalendarDays } from "./time.js";
import { universityLetterGrade, type UniversityProfile } from "./universities.js";

/**
 * Pure, dependency-free parsers for Oracle PeopleSoft Campus Solutions student self-service
 * (verified live against uOttawa uoCampus, `/psc/csprpr9www/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.*`).
 *
 * PeopleSoft renders every field as an element with a stable id such as `MTG_SCHED$3`
 * (field name + `$` + grid row). The parsers read those ids instead of table layout, so the
 * many nested layout tables PeopleSoft emits never matter. Values that drive decisions
 * (enrolment status, exam type, term names) accept both English and French wording; French
 * sessions are not verified live.
 */

// ── Element index ─────────────────────────────────────────────────────────────

interface IdHit {
  readonly tag: string;
  readonly openEnd: number;
}

const VOID_TAGS = new Set(["input", "img", "br", "hr", "meta", "link"]);
const PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** One pass over the opening tags; first occurrence of an id wins. Map order is document order. */
function indexIds(html: string): Map<string, IdHit> {
  const out = new Map<string, IdHit>();
  // One linear pass over opening tags: portal HTML is untrusted, and a backtracking tag regex
  // takes minutes on a page of unclosed tags.
  const nameRe = /[a-zA-Z][a-zA-Z0-9]*/y;
  let index = 0;
  for (;;) {
    const open = html.indexOf("<", index);
    if (open === -1) return out;
    nameRe.lastIndex = open + 1;
    const name = nameRe.exec(html);
    if (name === null || html[nameRe.lastIndex] === "_") {
      index = open + 1;
      continue;
    }
    const close = html.indexOf(">", nameRe.lastIndex);
    if (close === -1) return out;
    index = close + 1;
    const idM = /(?:^|\s)id\s*=\s*(?:'([^']*)'|"([^"]*)")/i.exec(
      html.slice(nameRe.lastIndex, close),
    );
    if (!idM) continue;
    const id = idM[1] ?? idM[2] ?? "";
    if (id && !out.has(id)) out.set(id, { tag: name[0].toLowerCase(), openEnd: close + 1 });
  }
}

/** Legend icons for a course that counts: "Taken", "Suivi", transfer credit, "Completed" (not "Not Taken", "Incomplete"). */
function isTakenStatus(alt: string): boolean {
  if (/\b(?:not|non|pas)\b|\bin-?compl/i.test(alt)) return false;
  return /\b(?:taken|suivi|transf\w*|compl[eé]t\w*)\b/i.test(alt);
}

/** Unit counts; French pages may write decimals with a comma ("1,5"). */
function parseUnits(text: string): number {
  return Number.parseFloat(text.trim().replace(/^(\d+),(\d+)$/, "$1.$2"));
}

const tagBalanceReCache = new Map<string, RegExp>();

/** Inner HTML of an element, balancing nested tags of the same name. */
function innerHtmlAt(html: string, hit: IdHit, requireClosed: boolean): string {
  if (VOID_TAGS.has(hit.tag)) return "";
  let re = tagBalanceReCache.get(hit.tag);
  if (!re) {
    re = new RegExp(`<(/?)${hit.tag}\\b[^>]*>`, "gi");
    tagBalanceReCache.set(hit.tag, re);
  }
  re.lastIndex = hit.openEnd;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(hit.openEnd, m.index);
  }
  return requireClosed ? "" : html.slice(hit.openEnd);
}

interface PsPage {
  readonly ids: Map<string, IdHit>;
  /** Plain text of the element with this id ("" when absent). `<br>` becomes ", ". */
  text(id: string): string;
  inner(id: string): string;
  /** Ids in document order whose name matches `re`. */
  idsMatching(re: RegExp): string[];
}

function psPage(html: string, requireClosed = false): PsPage {
  const ids = indexIds(html);
  const inner = (id: string): string => {
    const hit = ids.get(id);
    return hit ? innerHtmlAt(html, hit, requireClosed) : "";
  };
  return {
    ids,
    inner,
    text: (id) =>
      stripHtml(inner(id).replace(/<br\s*\/?>/gi, ", ")).replace(/^[,\s]+|[,\s]+$/g, ""),
    idsMatching: (re) => [...ids.keys()].filter((k) => re.test(k)),
  };
}

/** `alt` of the first image inside an element (PeopleSoft shows statuses as icons). */
function imageAlt(innerHtml: string): string {
  const m = /<img\b[^>]*\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(innerHtml);
  return stripHtml(m?.[1] ?? m?.[2] ?? "");
}

const rowOf = (id: string): string => id.slice(id.lastIndexOf("$") + 1);

// ── Session, form and terms ───────────────────────────────────────────────────

/**
 * True when PeopleSoft answered with its own sign-in page or a session-timeout notice instead of
 * the requested component. (An expired session behind SAML usually redirects to the IdP instead,
 * which the desktop bridge reports as `redirectedToSso`.)
 */
export function isPeopleSoftSessionExpired(html: string): boolean {
  const head = html.slice(0, 40_000);
  return (
    /<input\b[^>]*\bname\s*=\s*["']?(?:userid|pwd)["'\s>]/i.test(head) ||
    /<title>\s*Oracle\s*\|\s*PeopleSoft\s*Sign-?in/i.test(head) ||
    /Your session has (?:timed out|expired)|You have been signed out|Votre session a expiré/i.test(
      head,
    )
  );
}

/**
 * True when `pathname` lives under `componentBase`, also permitting PeopleSoft's dynamic multi-window
 * site suffix (e.g. `/psc/ps_9/EMPLOYEE/SA/c/` or `/psc/ps_19/EMPLOYEE/SA/c/` for base `/psc/ps/EMPLOYEE/SA/c/`).
 */
export function matchesPeopleSoftComponentBase(pathname: string, componentBase: string): boolean {
  if (pathname.startsWith(componentBase)) return true;
  const baseMatch = /^(\/psc\/)([A-Za-z0-9-]+)(\/.*)$/.exec(componentBase);
  if (!baseMatch) return false;
  const [, prefix, site, rest] = baseMatch;
  if (!pathname.startsWith(prefix!)) return false;
  const afterPrefix = pathname.slice(prefix!.length);
  const slash = afterPrefix.indexOf("/");
  if (slash === -1) return false;
  const seg = afterPrefix.slice(0, slash);
  const tail = afterPrefix.slice(slash);
  if (!tail.startsWith(rest!)) return false;
  return seg === site || new RegExp(`^${escapeRegExp(site!)}_(?:\\d+|newwin)$`).test(seg);
}

/** True for PeopleSoft's "You are not authorized..." stubs (both page-level and component 40,20 errors). */
export function isPeopleSoftNotAuthorized(html: string): boolean {
  return /You are not authorized (?:for this page|to access this component)|Vous n'êtes pas autorisé/i.test(
    html.slice(0, 60_000),
  );
}

/**
 * Extracts a same-site PeopleSoft Fluid component URL containing `targetToken` (e.g. `SSR_CRSE_HIST_FL`
 * or `SSR_VW_CLASS_FL`) when a Fluid Master/Detail shell embeds or links to its detail component.
 * Uses a strictly linear scan over untrusted HTML to avoid regex backtracking.
 */
export function findFluidTargetPath(html: string, targetToken: string): string | null {
  if (!/^[A-Za-z0-9_]+$/.test(targetToken)) return null;
  const slice = html.slice(0, 200_000);
  const lower = slice.toLowerCase();
  const tokenLower = targetToken.toLowerCase();
  const dotGbl = `${tokenLower}.gbl`;
  const pageParam = `page=${tokenLower}`;
  let pos = 0;
  for (;;) {
    const start = lower.indexOf("/psc/", pos);
    if (start === -1) return null;
    let end = start + 5;
    while (end < slice.length) {
      const ch = slice[end]!;
      if (ch === '"' || ch === "'" || ch === "<" || ch === ">" || ch <= " ") break;
      end += 1;
    }
    pos = end;
    if (end - start > 2000) continue;
    const raw = slice.slice(start, end).replace(/&amp;/g, "&");
    const rawLower = raw.toLowerCase();
    const qIdx = rawLower.indexOf("?");
    const pathPart = qIdx === -1 ? rawLower : rawLower.slice(0, qIdx);
    const queryPart = qIdx === -1 ? "" : rawLower.slice(qIdx + 1);
    if (
      pathPart.endsWith(`/${dotGbl}`) ||
      pathPart.endsWith(`.${dotGbl}`) ||
      (pathPart.endsWith(".gbl") &&
        (queryPart === pageParam ||
          queryPart.startsWith(`${pageParam}&`) ||
          queryPart.includes(`&${pageParam}&`) ||
          queryPart.endsWith(`&${pageParam}`)))
    ) {
      return raw;
    }
  }
}

export interface PeopleSoftForm {
  readonly action?: string;
  readonly hiddenFields: Record<string, string>;
}

/** The `win0` form every PeopleSoft component posts back to, with its hidden state fields (ICSID, ICStateNum…). */
export function parsePeopleSoftForm(html: string): PeopleSoftForm | null {
  const formRe = /<form\b([^>]*)>/gi;
  let fm: RegExpExecArray | null;
  while ((fm = formRe.exec(html)) !== null) {
    const attrs = fm[1]!;
    if (!/\bname\s*=\s*["']?win0["'\s>]/i.test(`${attrs}>`)) continue;
    const actionM = /\baction\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const action = (actionM?.[1] ?? actionM?.[2] ?? "").replace(/&amp;/g, "&").trim();
    const endRe = /<\/form\b/gi;
    endRe.lastIndex = fm.index;
    const end = endRe.exec(html)?.index;
    const body = html.slice(fm.index, end);
    const hiddenFields = Object.create(null) as Record<string, string>;
    const inputRe = /<input\b([^>]*)>/gi;
    let im: RegExpExecArray | null;
    while ((im = inputRe.exec(body)) !== null) {
      const ia = im[1]!;
      if (!/\btype\s*=\s*["']?hidden["'\s>/]/i.test(`${ia}>`)) continue;
      const nameM = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(ia);
      const valM = /\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(ia);
      const name = (nameM?.[1] ?? nameM?.[2] ?? "").trim();
      if (!name || PROTOTYPE_KEYS.has(name)) continue;
      hiddenFields[name] = (valM?.[1] ?? valM?.[2] ?? "").replace(/&amp;/g, "&");
    }
    return { ...(action ? { action } : {}), hiddenFields };
  }
  return null;
}

/** URL-encoded postback for a PeopleSoft button/link: the form's hidden state plus `ICAction` and any field values. */
export function buildPeopleSoftPostback(
  form: PeopleSoftForm,
  icAction: string,
  fields: Readonly<Record<string, string>> = {},
): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(form.hiddenFields)) params.set(k, v);
  params.set("ICAction", icAction);
  for (const [k, v] of Object.entries(fields)) params.set(k, v);
  return params.toString();
}

/**
 * Id of the push button whose id ends with `suffix` (PeopleSoft posts it as `ICAction`), e.g.
 * `SSR_PB_GO` for a term grid's Continue button or `_EXPAND_ALL` on My Academic Requirements.
 */
export function findPeopleSoftAction(html: string, suffix: string): string | null {
  const re = /<input\b[^>]*\btype\s*=\s*["']?button["']?[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const id = /\bid\s*=\s*(?:'([^']*)'|"([^"]*)")/i.exec(m[0]);
    const value = id?.[1] ?? id?.[2] ?? "";
    if (value.endsWith(suffix) && /^[A-Za-z0-9_$#]+$/.test(value)) return value;
  }
  return null;
}

export type PeopleSoftSeason = "winter" | "spring_summer" | "fall";

export interface PeopleSoftTerm {
  readonly season: PeopleSoftSeason;
  readonly year: number;
  /** Sortable `${year}${1|5|9}` code, e.g. `20269` for Fall 2026 (matches the suffix uOttawa puts on Brightspace shells). */
  readonly code: string;
  /** "Fall 2026", "Winter 2027", "Spring/Summer 2026". */
  readonly label: string;
}

const SEASON_WORDS: ReadonlyArray<readonly [RegExp, PeopleSoftSeason]> = [
  [
    /spring\s*\/\s*summer|printemps\s*\/\s*été|printemps-été|spring|summer|printemps|été|ete/i,
    "spring_summer",
  ],
  [/fall|autumn|automne/i, "fall"],
  [/winter|hiver/i, "winter"],
];
const SEASON_DIGIT: Record<PeopleSoftSeason, string> = {
  winter: "1",
  spring_summer: "5",
  fall: "9",
};
const SEASON_LABEL: Record<PeopleSoftSeason, string> = {
  winter: "Winter",
  spring_summer: "Spring/Summer",
  fall: "Fall",
};

/** Parses "2026 Fall Term", "Fall 2026", "Session d'automne 2026" or "2026 Spring/Summer Term". */
export function parsePeopleSoftTerm(raw: string): PeopleSoftTerm | null {
  const yearM = /\b(20\d{2})\b/.exec(raw);
  if (!yearM) return null;
  const season = SEASON_WORDS.find(([re]) => re.test(raw))?.[1];
  if (!season) return null;
  const year = Number(yearM[1]);
  return {
    season,
    year,
    code: `${year}${SEASON_DIGIT[season]}`,
    label: `${SEASON_LABEL[season]} ${year}`,
  };
}

export interface PeopleSoftTermOption {
  /** Radio button name to post (e.g. `SSR_DUMMY_RECV1$sels$0`). Empty on Fluid row-click pickers. */
  readonly radioName: string;
  /** Radio value: the grid row of this term. */
  readonly value: string;
  /** Fluid term-picker postback `ICAction` when selecting a term clicks a row instead of a radio button. */
  readonly action?: string;
  /** Term text as PeopleSoft shows it ("2026 Fall Term"). */
  readonly label: string;
  readonly term: PeopleSoftTerm | null;
}

/** Term-selection grid shown before My Class Schedule, Exam Schedule and View My Grades (Classic and Fluid). */
export function parsePeopleSoftTermOptions(html: string): PeopleSoftTermOption[] {
  const page = psPage(html);
  const out: PeopleSoftTermOption[] = [];
  // Concordia's second term grid numbers its rows from zero again.
  const hasSecondGrid = page.idsMatching(/^TERM_(?:CAR|VAL|DESCR)1\$\d+$/).length > 0;
  const inputRe = /<input\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = inputRe.exec(html)) !== null) {
    const attrs = m[1]!;
    if (!/\btype\s*=\s*["']?radio/i.test(attrs)) continue;
    const name = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const radioName = name?.[1] ?? name?.[2] ?? "";
    if (!/\$sels\$\d+$/.test(radioName)) continue;
    const valueM = /\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const value = valueM?.[1] ?? valueM?.[2] ?? "";
    if (!/^\d+$/.test(value)) continue;
    const suffix = hasSecondGrid && radioName.startsWith("SSR_DUMMY_RECV2$") ? "1" : "";
    const label =
      page.text(`TERM_CAR${suffix}$${value}`) ||
      page.text(`TERM_VAL${suffix}$${value}`) ||
      page.text(`TERM_DESCR${suffix}$${value}`);
    if (!label) continue;
    out.push({ radioName, value, label, term: parsePeopleSoftTerm(label) });
  }
  if (out.length > 0) return out;
  // PeopleSoft Fluid term selector (SSR_TERM_STA2_FL / SSR_TERM_STA3_FL / SSR_CSTRMPRV_VW):
  // rows post their own id as ICAction without a radio button.
  for (const id of page.idsMatching(
    /^(?:SSR_CSTRMPRV_VW\$0_row_\d+|SSR_TERM_STA[23]_FL_(?:TERM_)?DESCR\$\d+|TERM_GRID\$0_row_\d+)$/,
  )) {
    const label = page.text(id);
    const term = parsePeopleSoftTerm(label);
    if (!term) continue;
    const row = /\d+$/.exec(id)?.[0] ?? "0";
    out.push({ radioName: "", value: row, action: id, label, term });
  }
  return out;
}

const TERM_MONTHS: Record<PeopleSoftSeason, readonly [number, number]> = {
  winter: [0, 3],
  spring_summer: [4, 7],
  fall: [8, 11],
};

/**
 * Orders terms for "what is the student taking now": the term whose months contain `now` first,
 * then upcoming terms (nearest first), then past terms (most recent first). Unparseable labels go last.
 */
export function rankPeopleSoftTerms<T extends { readonly term: PeopleSoftTerm | null }>(
  options: ReadonlyArray<T>,
  now = new Date(),
): T[] {
  const nowIdx = now.getFullYear() * 12 + now.getMonth();
  const score = (o: T): number => {
    if (!o.term) return Number.MAX_SAFE_INTEGER;
    const [from, to] = TERM_MONTHS[o.term.season];
    const start = o.term.year * 12 + from;
    const end = o.term.year * 12 + to;
    if (nowIdx >= start && nowIdx <= end) return 0;
    if (start > nowIdx) return 1_000 + (start - nowIdx);
    return 100_000 + (nowIdx - end);
  };
  return [...options].sort((a, b) => score(a) - score(b));
}

/** Whether a term's months are still ahead, so it cannot have grades yet. */
export function isUpcomingPeopleSoftTerm(term: PeopleSoftTerm, now = new Date()): boolean {
  const start = term.year * 12 + TERM_MONTHS[term.season][0];
  return start > now.getFullYear() * 12 + now.getMonth();
}

/** Term shown in a component's header, e.g. "2026 Fall Term | Undergraduate | University of Ottawa". */
function headerTerm(page: PsPage): PeopleSoftTerm | null {
  const fluid = parsePeopleSoftTerm(page.text("TERM_VAL_TBL_DESCR"));
  if (fluid) return fluid;
  const id = page.idsMatching(/^DERIVED_REGFRM1_SSR_STDNTKEY_DESCR/)[0];
  return id ? parsePeopleSoftTerm(page.text(id).split("|")[0] ?? "") : null;
}

// ── Dates, times, days ────────────────────────────────────────────────────────

/** "09/09/2026" (MM/DD/YYYY, PeopleSoft's en-CA default, unless `dayFirst`), "2026/09/09" or "2026-09-09". */
export function parsePeopleSoftDate(raw: string, dayFirst = false): IsoDate | undefined {
  const s = raw.trim();
  const ymd = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (ymd) return validateIsoDate(ymd[1]!, ymd[2]!, ymd[3]!);
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (mdy) {
    const a = Number(mdy[1]);
    // Also day-first when the first part cannot be a month.
    return dayFirst || a > 12
      ? validateIsoDate(mdy[3]!, mdy[2]!, mdy[1]!)
      : validateIsoDate(mdy[3]!, mdy[1]!, mdy[2]!);
  }
  return undefined;
}

/** A class's first and last date. Quest can also write them with "-" or ".". */
function parseDateRange(raw: string, dayFirst: boolean): Array<IsoDate | undefined> {
  return raw
    .split(/\s+-\s+/, 2)
    .map((date) => parsePeopleSoftDate(date.replace(/[-.]/g, "/"), dayFirst));
}

/** Students pick the date order in Quest, so a page is day-first when more of its classes fit the term that way. */
function isDayFirst(ranges: ReadonlyArray<string>, term: PeopleSoftTerm | null): boolean {
  // One date like "30/07/2027" settles it.
  if (ranges.some((range) => /(?:^|\s)(?:1[3-9]|[23]\d)[-/.]/.test(range))) return true;
  if (!term) return false;
  const [from, to] = TERM_MONTHS[term.season];
  const termStart = `${term.year}-${String(from + 1).padStart(2, "0")}-01`;
  const termEnd = `${term.year}-${String(to + 1).padStart(2, "0")}-31`;
  const daysInTerm = (range: string, dayFirst: boolean): number => {
    const [start = "", end = ""] = parseDateRange(range, dayFirst);
    const inTerm = termStart <= start && start <= end && end <= termEnd;
    return inTerm ? diffCalendarDays(start, end) + 1 : 0;
  };
  // "09/09/2026 - 12/09/2026" fits Fall both ways, so a class counts for the order in which it runs longer.
  const classesFor = (dayFirst: boolean): number =>
    ranges.filter((range) => daysInTerm(range, dayFirst) > daysInTerm(range, !dayFirst)).length;
  return classesFor(true) > classesFor(false);
}

function parseTimeRange(raw: string): { start: ClockTime; end: ClockTime } | null {
  const parts = raw.split(/\s*[-–—]\s*|\s+to\s+/i);
  if (parts.length !== 2) return null;
  const norm = (t: string) => t.replace(/\s+/g, "").replace(/h/i, ":");
  const start = parseBannerClockTime(norm(parts[0]!));
  const end = parseBannerClockTime(norm(parts[1]!));
  return start && end ? { start, end } : null;
}

const DAY_TOKENS: Record<string, Weekday> = {
  mo: "Mon",
  tu: "Tue",
  we: "Wed",
  th: "Thu",
  fr: "Fri",
  sa: "Sat",
  su: "Sun",
  lu: "Mon",
  ma: "Tue",
  me: "Wed",
  je: "Thu",
  ve: "Fri",
  di: "Sun",
  // Waterloo writes one letter ("MWF"), except in "Th".
  m: "Mon",
  t: "Tue",
  w: "Wed",
  f: "Fri",
  s: "Sat",
  u: "Sun",
};

/** "MoWe" or "MW" → Mon, Wed. Returns [] when any token is unknown, so garbage never becomes a meeting. */
function parseDays(raw: string): Weekday[] {
  const s = raw.trim();
  if (!/^(?:[A-Z][a-z]?)+$/.test(s)) return [];
  const out: Weekday[] = [];
  for (const token of s.match(/[A-Z][a-z]?/g)!) {
    const d = DAY_TOKENS[token.toLowerCase()];
    if (!d) return [];
    if (!out.includes(d)) out.push(d);
  }
  return out;
}

const isPlaceholder = (s: string): boolean =>
  /^(?:tba|tbd|n\/?a|staff|to be announced|à déterminer|-)?$/i.test(s.trim());

/**
 * Subject plus number: "ITI 1120" at uOttawa, "CPS 109" at TMU, "COMMST 100", "PD 11" and "BUS 495RW" at
 * Waterloo. A degree audit's "CSI 4###" or "CSI 4XX" is any course at that level, not a code.
 */
const COURSE_CODE_RE = /^([A-Z]{2,6})\s*(\d{1,4}[A-Z]?|\d{3,4}[A-Z]{2})\b(?!#)/;

// Read only when the standard pattern finds nothing, so other schools' codes keep their meaning.
const MCMASTER_CODE_RE = new RegExp("^" + MCMASTER_COURSE_PATTERN + "(?=$|[^A-Z0-9#])");

function normalizeCourseCode(raw: string): string | null {
  const text = raw.trim().toUpperCase();
  const m = COURSE_CODE_RE.exec(text) ?? MCMASTER_CODE_RE.exec(text);
  return m ? m[1]! + " " + m[2]! : null;
}

function scheduleTitle(header: string): string {
  const upper = header.trim().toUpperCase();
  const m = MCMASTER_CODE_RE.exec(upper);
  if (m && !COURSE_CODE_RE.test(upper)) {
    return header
      .trim()
      .slice(m[0].length)
      .replace(/^\s*[-–—]\s*/, "")
      .trim();
  }
  return header.replace(/^[A-Z]{2,6}\s*\d{1,4}[A-Z]{0,2}\s*[-–—]\s*/i, "").trim();
}

function meetingKind(component: string): ClassMeeting["kind"] {
  const s = component.toLowerCase();
  if (/lab/.test(s)) return "Lab";
  if (/tut|disc|dgd/.test(s)) return "Tutorial";
  if (/s[ée]m/.test(s)) return "Seminar";
  return "Lecture";
}

// ── My Class Schedule (SSR_SSENRL_LIST, list view) ────────────────────────────

export interface PeopleSoftScheduledCourse {
  readonly courseCode: string;
  readonly title: string;
  readonly status: string;
  readonly meetings: ClassMeeting[];
}

/**
 * Finds each `<td class="PAGROUPDIVIDER">...</td>` (one per enrolled class) in one linear pass:
 * portal HTML is untrusted, and a backtracking regex over it can take minutes on a crafted page.
 */
function groupDividerCells(html: string): Array<{ index: number; text: string }> {
  const cells: Array<{ index: number; text: string }> = [];
  const closeRe = /<\/td>/gi;
  let index = 0;
  for (;;) {
    const open = html.indexOf("<", index);
    if (open === -1) return cells;
    if (!/^<td\b/i.test(html.slice(open, open + 4))) {
      index = open + 1;
      continue;
    }
    const tagEnd = html.indexOf(">", open + 3);
    if (tagEnd === -1) return cells;
    if (!/class\s*=\s*['"]PAGROUPDIVIDER['"]/i.test(html.slice(open, tagEnd))) {
      index = tagEnd + 1;
      continue;
    }
    closeRe.lastIndex = tagEnd + 1;
    const close = closeRe.exec(html);
    if (close === null) return cells;
    cells.push({ index: open, text: stripHtml(html.slice(tagEnd + 1, close.index)) });
    index = close.index + close[0].length;
  }
}

/** Fluid enrollment summary (`SSR_VW_CLASS_FL`) groups component rows under each course heading. */
function parseFluidClassSchedule(
  page: PsPage,
  resolveCourseId: (courseCode: string) => CourseId,
): PeopleSoftScheduledCourse[] {
  const courses: PeopleSoftScheduledCourse[] = [];
  const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  for (const groupId of page.idsMatching(/^win\d+divSSR_SBJCT_LVL1_row\$\d+$/)) {
    const group = psPage(page.inner(groupId));
    const row = rowOf(groupId);
    const heading = group.text(`DERIVED_SSR_FL_SSR_SCRTAB_DTLS$${row}`);
    const standard = /^([A-Z]{2,10})\s*(\d{3,4}[A-Z]?|\d{5}[A-Z]{0,2})\b/.exec(
      heading.trim().toUpperCase(),
    );
    const codeMatch = standard ?? MCMASTER_CODE_RE.exec(heading.trim().toUpperCase());
    const courseCode = codeMatch ? `${codeMatch[1]} ${codeMatch[2]}` : undefined;
    const status = group.text(`DERIVED_SSR_FL_SSR_DRV_STAT$392$$${row}`);
    if (!courseCode || !/^enrolled$/i.test(status)) continue;
    const courseId = resolveCourseId(courseCode);
    const meetings: ClassMeeting[] = [];
    for (const id of group.idsMatching(/^DERIVED_SSR_FL_SSR_SBJ_CAT_NBR\$355\$\$\d+$/)) {
      const label = group.text(id);
      const component = /^Section\s+(\S+)\s+(\w+)\s+(\d+)$/i.exec(label);
      // Sheridan lists the component first, with day-first dates and no CRN.
      const sheridan = /^(\w+)\s+-\s+Section\s+(\S+)$/i.exec(label);
      const r = rowOf(id);
      const rawDays = group
        .text(`DERIVED_SSR_FL_SSR_DAYS1$${r}`)
        .replace(/^Days:\s*/i, "")
        .trim();
      const dayTokens = rawDays.toLowerCase().split(/[,\s]+/);
      const matchedDays: Weekday[] = dayNames
        .filter((name) => dayTokens.includes(name.toLowerCase()))
        .map((name) => name.slice(0, 3) as Weekday);
      const days = matchedDays.length > 0 ? matchedDays : parseDays(rawDays);
      const times = parseTimeRange(
        group.text(`DERIVED_SSR_FL_SSR_DAYSTIMES1$${r}`).replace(/^Times:\s*/i, ""),
      );
      const section = component?.[1] ?? sheridan?.[2];
      const kind = component?.[2] ?? sheridan?.[1];
      const crn = component?.[3];
      if (!section || !kind || !times || times.end <= times.start || days.length === 0) continue;
      const location = group.text(`DERIVED_SSR_FL_SSR_DRV_ROOM1$${r}`);
      const [rawFrom, rawTo] = group.text(`DERIVED_SSR_FL_SSR_ST_END_DT1$${r}`).split(/\s+-\s+/);
      const startDate = parsePeopleSoftDate(rawFrom ?? "", !!sheridan);
      const endDate = parsePeopleSoftDate(rawTo ?? "", !!sheridan);
      for (const day of days) {
        meetings.push({
          id: `mtg_${crn ?? courseCode.replace(" ", "") + "_" + section}_${day}_${times.start.replace(":", "")}_${r}` as MeetingId,
          courseId,
          courseCode,
          section,
          ...(crn ? { crn: crn.slice(0, 24) } : {}),
          kind: meetingKind(kind),
          day,
          startTime: times.start,
          endTime: times.end,
          ...(location && !isPlaceholder(location) ? { location: location.slice(0, 180) } : {}),
          ...(startDate ? { startDate } : {}),
          ...(endDate ? { endDate } : {}),
        });
      }
    }
    const title =
      heading
        .trim()
        .slice(codeMatch![0].length)
        .replace(/^\s*[-–—:]\s*/, "")
        .trim() || courseCode;
    courses.push({ courseCode, title: title.slice(0, 240), status, meetings });
  }
  return courses;
}

/**
 * Parses the list view of My Class Schedule after a term was chosen. Dropped and waitlisted
 * classes are left out. Rows with a blank class number continue the previous class
 * (e.g. a lecture that meets twice a week).
 */
export function parsePeopleSoftClassSchedule(
  html: string,
  resolveCourseId: (courseCode: string) => CourseId,
): { readonly term: PeopleSoftTerm | null; readonly courses: PeopleSoftScheduledCourse[] } {
  const page = psPage(html);
  const term = headerTerm(page);
  const headers = groupDividerCells(html);
  if (headers.length === 0)
    return { term, courses: parseFluidClassSchedule(page, resolveCourseId) };
  // Only rows 0 to 99: reading an unclosed cell scans the rest of the page, so a hostile page could take very long.
  const dayFirst = isDayFirst(
    page.idsMatching(/^MTG_DATES\$\d{1,2}$/).map((id) => page.text(id)),
    term,
  );

  const courses: PeopleSoftScheduledCourse[] = [];
  const usedIds = new Set<string>();
  for (let i = 0; i < headers.length; i++) {
    const header = headers[i]!;
    const courseCode = normalizeCourseCode(header.text);
    if (!courseCode) continue;
    const title = scheduleTitle(header.text) || courseCode;
    const slice = html.slice(header.index, headers[i + 1]?.index ?? html.length);
    const rowsIn = (field: string): string[] => {
      const re = new RegExp(`\\bid\\s*=\\s*['"]${escapeRegExp(field)}\\$(\\d+)['"]`, "g");
      return [...slice.matchAll(re)].map((x) => x[1]!);
    };
    const status = rowsIn("STATUS").map((r) => page.text(`STATUS$${r}`))[0] ?? "";
    if (/drop|abandon|wait|attente|liste/i.test(status)) continue;

    const courseId = resolveCourseId(courseCode);
    const meetings: ClassMeeting[] = [];
    let classNbr = "";
    let section = "";
    let component = "";
    for (const r of rowsIn("MTG_SCHED")) {
      classNbr = page.text(`DERIVED_CLS_DTL_CLASS_NBR$${r}`) || classNbr;
      section = page.text(`MTG_SECTION$${r}`) || section;
      component = page.text(`MTG_COMP$${r}`) || component;
      const sched = page.text(`MTG_SCHED$${r}`);
      const sm = /^([A-Za-z]+)\s+(.+)$/.exec(sched);
      if (!sm) continue;
      const days = parseDays(sm[1]!);
      const times = parseTimeRange(sm[2]!);
      if (days.length === 0 || !times) continue;
      const loc = page.text(`MTG_LOC$${r}`);
      const instr = page.text(`DERIVED_CLS_DTL_SSR_INSTR_LONG$${r}`);
      const [startDate, endDate] = parseDateRange(page.text(`MTG_DATES$${r}`), dayFirst);
      for (const day of days) {
        const base = `mtg_${classNbr || courseCode.replace(/\s+/g, "")}_${day}_${times.start.replace(":", "")}`;
        let id = base;
        for (let n = 2; usedIds.has(id); n++) id = `${base}_${n}`;
        usedIds.add(id);
        meetings.push({
          id: id as MeetingId,
          courseId,
          courseCode,
          ...(section ? { section } : {}),
          ...(classNbr ? { crn: classNbr.slice(0, 24) } : {}),
          ...(instr && !isPlaceholder(instr) ? { instructor: instr.slice(0, 120) } : {}),
          kind: meetingKind(component),
          day,
          startTime: times.start,
          endTime: times.end,
          ...(loc && !isPlaceholder(loc) ? { location: loc.slice(0, 180) } : {}),
          ...(startDate ? { startDate } : {}),
          ...(endDate ? { endDate } : {}),
        });
      }
    }
    courses.push({ courseCode, title: title.slice(0, 240), status, meetings });
  }
  return { term, courses };
}

// ── My Exam Schedule (SSR_SSENRL_EXAM_L) ──────────────────────────────────────

/**
 * Parses My Exam Schedule after a term was chosen. Rows for the same exam in several rooms
 * (split by surname) merge into one exam whose location lists every room.
 */
export function parsePeopleSoftExamSchedule(
  html: string,
  opts?: {
    readonly sourceId?: SourceId;
    readonly courseIdLookup?: (courseCode: string) => CourseId | undefined;
  },
): ExamEvent[] {
  const page = psPage(html);
  const term = headerTerm(page);
  const dateIds = new Map(page.idsMatching(/EXAM_DT\$\d+$/).map((id) => [rowOf(id), id] as const));
  const exams: ExamEvent[] = [];
  const byKey = new Map<string, { exam: ExamEvent; rooms: string[] }>();

  for (const id of page.idsMatching(/^CLASS_NAME\$\d+$/)) {
    const r = rowOf(id);
    const className = page.text(id); // "ABC 1234-E00, (1234)": section, then class number
    const courseCode = normalizeCourseCode(className);
    const dateId = dateIds.get(r);
    const date = dateId ? parsePeopleSoftDate(page.text(dateId)) : undefined;
    const times = parseTimeRange(
      page.text(`DERIVED_REGFRM1_SSR_MTG_SCHED_LONG$${r}`).replace(/^[A-Za-z]+\s+(?=\d)/, ""),
    );
    if (!courseCode || !date || !times) continue;
    const section = /^\s*[A-Z]{2,6}\s*\d{1,4}[A-Z]{0,2}\s*-\s*([A-Z0-9]+)/i
      .exec(className)?.[1]
      ?.slice(0, 24);
    const classNbr = /\((\d{3,6})\)/.exec(className)?.[1];
    const rawTitle = page
      .text(`DERIVED_REGFRM1_DESCR45$${r}`)
      .replace(/\s*\([^)]*\)\s*$/, "")
      .trim();
    const rawType = page.text(`EXAM_TYPE1$${r}`).toLowerCase();
    const examType: ExamEvent["examType"] = /defer|différ/.test(rawType)
      ? "Deferred"
      : /mid|mi-|intra/.test(rawType)
        ? "Midterm"
        : /final/.test(rawType)
          ? "Final"
          : "Other";
    const room = page.text(`DERIVED_REGFRM1_SSR_MTG_LOC_LONG$${r}`);
    const key = `${courseCode}|${section ?? ""}|${examType}|${date}|${times.start}|${times.end}`;
    const existing = byKey.get(key);
    if (existing) {
      if (room && !isPlaceholder(room) && !existing.rooms.includes(room)) existing.rooms.push(room);
      continue;
    }
    const courseId = opts?.courseIdLookup?.(courseCode);
    const exam: ExamEvent = {
      id: `exam_${term?.code ?? "cur"}_${courseCode.replace(/\s+/g, "")}${section ?? ""}_${date}_${times.start.replace(":", "")}` as ExamId,
      ...(courseId ? { courseId } : {}),
      courseCode,
      ...(section ? { section: section.slice(0, 24) } : {}),
      title: (rawTitle || `${courseCode} ${examType === "Other" ? "Exam" : examType}`).slice(
        0,
        240,
      ),
      ...(classNbr ? { crn: classNbr } : {}),
      ...(term ? { termCode: term.code } : {}),
      examType,
      date,
      startTime: times.start,
      endTime: times.end,
      delivery: "tba",
      alternate: false,
      sourceIds: opts?.sourceId ? [opts.sourceId] : [],
    };
    byKey.set(key, { exam, rooms: room && !isPlaceholder(room) ? [room] : [] });
    exams.push(exam);
  }

  return exams.map((exam) => {
    const rooms = byKey.get(
      `${exam.courseCode}|${exam.section ?? ""}|${exam.examType}|${exam.date}|${exam.startTime}|${exam.endTime}`,
    )!.rooms;
    if (rooms.length === 0) return exam;
    const location = rooms.join(", ").slice(0, 180);
    return {
      ...exam,
      location,
      delivery: /on\s*line|en ligne|virtual|virtuel/i.test(location) ? "online" : "in_person",
    };
  });
}

export const MCMASTER_EXAM_COMPONENT = "MCM_CUSTOM_MENU.MCM_DTB_PTT.GBL";

const EXAM_MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

function mcmasterExamDate(raw: string): IsoDate | undefined {
  const m =
    /^(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+)?([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/i.exec(
      raw.trim(),
    );
  if (!m) return parsePeopleSoftDate(raw);
  const month = EXAM_MONTHS.indexOf(m[1]!.toLowerCase()) + 1;
  return month ? validateIsoDate(m[3]!, String(month), m[2]!) : undefined;
}

function mcmasterExamDuration(raw: string): number | undefined {
  const s = raw.trim();
  const hm = /^(\d{1,2})\s+hours?(?:(?:\s*,\s*|\s+and\s+|\s+)(\d{1,3})\s+minutes?)?$/i.exec(s);
  const mm = /^(\d{1,3})\s+minutes?$/i.exec(s);
  const minutes = hm ? Number(hm[1]) * 60 + Number(hm[2] ?? 0) : mm ? Number(mm[1]) : 0;
  return minutes > 0 ? minutes : undefined;
}

/** Exam events listed on McMaster Mosaic's custom My Exam Schedule page. */
export function parseMcMasterExamEvents(
  html: string,
): Array<{ readonly action: string; readonly label: string }> {
  const page = psPage(html);
  return page
    .idsMatching(/^MCM_DTB_PTTLIST_DESCR254\$\d+$/)
    .filter((id) => page.ids.get(id)?.tag === "a")
    .map((id) => ({ action: id, label: page.text(id) }));
}

/** Multiple rooms may share a sitting, but conflicting end times make the schedule unreliable. */
export function addMcMasterExam(exams: Map<ExamId, ExamEvent>, exam: ExamEvent): boolean {
  const existing = exams.get(exam.id);
  if (!existing) {
    exams.set(exam.id, exam);
    return true;
  }
  if (existing.endTime !== exam.endTime) return false;
  if (!exam.location) return true;
  const rooms = new Set([existing.location, exam.location].flatMap((s) => s?.split(", ") ?? []));
  exams.set(exam.id, {
    ...existing,
    location: [...rooms].join(", ").slice(0, 180),
    delivery: existing.delivery === "online" ? "online" : exam.delivery,
  });
  return true;
}

/** Reads the exam table McMaster Mosaic returns after an exam event is opened. */
export function parseMcMasterExamSchedule(
  html: string,
  opts: {
    readonly eventLabel?: string;
    readonly sourceId?: SourceId;
    readonly courseIdLookup?: (courseCode: string) => CourseId | undefined;
  } = {},
): { readonly tableFound: boolean; readonly exams: ExamEvent[]; readonly unreadableRows: number } {
  const page = psPage(html);
  const rows = new Set(
    page.idsMatching(/^MCM_DTB_PTTDTL_(?:SD_TEXT254_[1-5]|SSR_DESCR254_1)\$\d+$/).map(rowOf),
  );
  const tableFound = rows.size > 0 || page.idsMatching(/^MCM_DTB_PTTDTL\$scroll\$\d+$/).length > 0;
  const label = (opts.eventLabel ?? "").toLowerCase();
  const examType: ExamEvent["examType"] = /defer/.test(label)
    ? "Deferred"
    : /mid/.test(label)
      ? "Midterm"
      : /final/.test(label)
        ? "Final"
        : "Other";
  const exams = new Map<ExamId, ExamEvent>();
  let unreadableRows = 0;
  for (const r of rows) {
    const field = (name: string) => page.text(name + "$" + r);
    const rawCode = field("MCM_DTB_PTTDTL_SD_TEXT254_1");
    const title = field("MCM_DTB_PTTDTL_SSR_DESCR254_1");
    const rawDate = field("MCM_DTB_PTTDTL_SD_TEXT254_2");
    const rawTime = field("MCM_DTB_PTTDTL_SD_TEXT254_3");
    const room = field("MCM_DTB_PTTDTL_SD_TEXT254_4");
    const rawDuration = field("MCM_DTB_PTTDTL_SD_TEXT254_5");
    if (!rawCode && !title && !rawDate && !rawTime && !room && !rawDuration) continue;

    const courseCode = normalizeCourseCode(rawCode);
    const date = mcmasterExamDate(rawDate);
    const startTime = /^(\d{1,2}):(\d{2})\s*(?:am|pm|a\.m\.|p\.m\.)$/i.test(rawTime)
      ? parseBannerClockTime(rawTime)
      : undefined;
    const durationMinutes = mcmasterExamDuration(rawDuration);
    if (
      !courseCode ||
      courseCode.replace(/\s/g, "") !== rawCode.toUpperCase().replace(/\s/g, "") ||
      !date ||
      !startTime ||
      !durationMinutes
    ) {
      unreadableRows++;
      continue;
    }
    const end =
      Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3, 5)) + durationMinutes;
    const endTime =
      end < 24 * 60
        ? parseBannerClockTime(Math.floor(end / 60) + ":" + String(end % 60).padStart(2, "0"))
        : undefined;
    if (!endTime) {
      unreadableRows++;
      continue;
    }
    const examId = [
      "exam",
      date,
      courseCode.replace(/\s+/g, ""),
      startTime.replace(":", ""),
      "mcmaster",
    ].join("_") as ExamId;
    const location = room && !isPlaceholder(room) ? room.slice(0, 180) : undefined;
    const delivery: ExamEvent["delivery"] = location
      ? /on\s*line|virtual/i.test(location)
        ? "online"
        : "in_person"
      : "tba";
    const courseId = opts.courseIdLookup?.(courseCode);
    const exam: ExamEvent = {
      id: examId,
      ...(courseId ? { courseId } : {}),
      courseCode,
      title: (title || courseCode + " " + (examType === "Other" ? "Exam" : examType)).slice(0, 240),
      examType,
      date,
      startTime,
      endTime,
      durationMinutes,
      ...(location ? { location } : {}),
      delivery,
      alternate: false,
      sourceIds: opts.sourceId ? [opts.sourceId] : [],
    };
    if (!addMcMasterExam(exams, exam)) unreadableRows++;
  }
  return { tableFound, exams: [...exams.values()], unreadableRows };
}

// ── My Course History (SSS_MY_CRSEHIST) ───────────────────────────────────────

export interface PeopleSoftGradingRules {
  /** Letter grade → grade points (the university profile's `gradePoints`). */
  readonly gradePoints: Readonly<Record<string, number>>;
  /** Grades that earn no credit. Grades outside `gradePoints` and `zeroPointGrades` that are not here earn credit only if they look like a pass (S, P, CR) or are in `creditGrades`. */
  readonly failingGrades: ReadonlyArray<string>;
  /** Non-letter failures that still count in the GPA at 0 points (uOttawa: EIN, ABS). */
  readonly zeroPointGrades: ReadonlyArray<string>;
  /** The school's own credit-without-GPA designations (TMU: PSD, CRT). */
  readonly creditGrades?: ReadonlyArray<string>;
  /** Set when final grades are percentages (the university profile's `percentGrades`). */
  readonly percentGrades?: UniversityProfile["percentGrades"];
  /** Subjects that View My Grades counts in neither the average nor the credits (the profile's `uncountedSubjects`). */
  readonly uncountedSubjects?: ReadonlyArray<string> | undefined;
}

const PASS_NO_GPA = /^(?:S|P|CR|SAT|PASS)$/i;

function scorePeopleSoftGrade(
  grade: string,
  credits: number,
  rules: PeopleSoftGradingRules,
  zero: ReadonlySet<string>,
  credit: ReadonlySet<string>,
  isTransfer = false,
): { earnedCredits: number; gpaHours: number; qualityPoints: number } {
  const pts = finalGradePoints(grade, rules);
  const failed = isFailingGrade(grade, rules);
  if (pts !== undefined) {
    return {
      gpaHours: credits,
      qualityPoints: pts * credits,
      earnedCredits: failed ? 0 : credits,
    };
  }
  if (zero.has(grade)) {
    return { gpaHours: credits, qualityPoints: 0, earnedCredits: 0 };
  }
  if (isTransfer || credit.has(grade) || (PASS_NO_GPA.test(grade) && !failed)) {
    return { gpaHours: 0, qualityPoints: 0, earnedCredits: credits };
  }
  return { gpaHours: 0, qualityPoints: 0, earnedCredits: 0 };
}

/** Extracts cell text from a single `<tr>...</tr>` slice linearly without nested backtracking. */
function extractTableCells(rowHtml: string, tag: "th" | "td"): string[] {
  const cells: string[] = [];
  const openTag = `<${tag}`;
  const closeTag = `</${tag}>`;
  const lower = rowHtml.toLowerCase();
  let pos = 0;
  for (;;) {
    const start = lower.indexOf(openTag, pos);
    if (start === -1) return cells;
    const afterName = lower[start + openTag.length];
    if (
      afterName !== ">" &&
      afterName !== " " &&
      afterName !== "\t" &&
      afterName !== "\n" &&
      afterName !== "\r"
    ) {
      pos = start + openTag.length;
      continue;
    }
    const gt = lower.indexOf(">", start + openTag.length);
    if (gt === -1) return cells;
    const end = lower.indexOf(closeTag, gt + 1);
    if (end === -1) return cells;
    const inner = rowHtml.slice(gt + 1, end);
    cells.push(stripHtml(inner) || imageAlt(inner));
    pos = end + closeTag.length;
  }
}

/** Parses Fluid Course History (`SSR_CRSE_HIST_FL`) rendered as field IDs or a `ps_grid-flex` table. */
function parseFluidCourseHistory(
  html: string,
  page: PsPage,
  rules: PeopleSoftGradingRules,
  zero: ReadonlySet<string>,
  credit: ReadonlySet<string>,
): TranscriptCourse[] {
  const out: TranscriptCourse[] = [];
  const appendRow = (raw: {
    course: string;
    title: string;
    termText: string;
    grade: string;
    unitsText: string;
    status: string;
    repeat?: string;
  }) => {
    const courseCode = normalizeCourseCode(raw.course);
    const grade = raw.grade.trim().toUpperCase();
    const termText = raw.termText.trim();
    if (!courseCode || !termText || !grade) return;
    if (/progress|planned|en cours|planifi/i.test(raw.status)) return;
    const units = parseUnits(raw.unitsText);
    const credits = Number.isFinite(units) && units > 0 ? units : 0;
    const priorAttempt = /^R\b|prior attempt|tentative ant[ée]rieure/i.test(
      (raw.repeat ?? "").trim(),
    );
    const term = parsePeopleSoftTerm(termText);
    const scored = priorAttempt
      ? { earnedCredits: 0, gpaHours: 0, qualityPoints: 0 }
      : scorePeopleSoftGrade(
          grade,
          credits,
          rules,
          zero,
          credit,
          /transfer|transf/i.test(raw.status),
        );
    out.push({
      termCode: term?.code ?? termText.slice(0, 24),
      termLabel: (term?.label ?? termText).slice(0, 80),
      courseCode,
      title: (raw.title.trim() || courseCode).slice(0, 240),
      finalGrade: grade.slice(0, 24),
      attemptedCredits: credits,
      earnedCredits: scored.earnedCredits,
      gpaHours: scored.gpaHours,
      qualityPoints: scored.qualityPoints,
    });
  };

  // 1. Fluid field-id convention (`SSR_CRSE_HIST_FL_CRSE_NAME$0` / `DERIVED_SSR_FL_SSR_CRSE_DESCR$0`).
  // Prefer `SSR_CRSE_HIST_FL_CRSE_NAME` when both aliases exist so a row is never emitted twice.
  const primaryIds = page.idsMatching(/^SSR_CRSE_HIST_FL_CRSE_NAME\$\d+$/);
  const fluidIds =
    primaryIds.length > 0 ? primaryIds : page.idsMatching(/^DERIVED_SSR_FL_SSR_CRSE_DESCR\$\d+$/);
  for (const id of fluidIds) {
    const r = rowOf(id);
    const statusHtml =
      page.inner(`win0divSSR_CRSE_INFO_V_SSR_CRSE_STATUS$${r}`) ||
      page.inner(`win0divCRSE_STATUS$${r}`) ||
      page.inner(`DERIVED_SSR_FL_SSR_STATUS_DESCR$${r}`);
    appendRow({
      course: page.text(id),
      title:
        page.text(`SSR_CRSE_INFO_V_COURSE_TITLE_LONG$${r}`) ||
        page.text(`DERIVED_SSR_FL_SSR_DESCR80$${r}`) ||
        page.text(`CRSE_DESCR$${r}`) ||
        page.text(`CRSE_LINK$${r}`),
      termText:
        page.text(`SSR_CRSE_INFO_V_SSR_TERM_DESCR$${r}`) ||
        page.text(`CRSE_TERM$${r}`) ||
        page.text(`TERM_DESCR$${r}`),
      grade:
        page.text(`SSR_CRSE_INFO_V_CRSE_GRADE_OFF$${r}`) ||
        page.text(`DERIVED_SSR_FL_CRSE_GRADE_OFF$${r}`) ||
        page.text(`CRSE_GRADE$${r}`) ||
        page.text(`win0divDERIVED_SSS_HST_SSR_GRADE_LONG$${r}`),
      unitsText:
        page.text(`SSR_CRSE_INFO_V_UNT_TAKEN$${r}`) ||
        page.text(`CRSE_UNITS$${r}`) ||
        page.text(`UNT_TAKEN$${r}`),
      status: imageAlt(statusHtml) || stripHtml(statusHtml),
      repeat: page.text(`DERIVED_SSS_HST_DESCR45$${r}`) || page.text(`CRSE_REPEAT$${r}`),
    });
  }
  if (out.length > 0) return out;

  // 2. Fluid flex-grid table (`table.ps_grid-flex` with Course / Description / Term / Grade / Units / Status columns).
  const lower = html.toLowerCase();
  let pos = 0;
  for (;;) {
    const tblStart = lower.indexOf("<table", pos);
    if (tblStart === -1) break;
    const tblEnd = lower.indexOf("</table>", tblStart);
    if (tblEnd === -1) break;
    pos = tblEnd + 8;
    const tableHtml = html.slice(tblStart, tblEnd + 8);
    const tableLower = tableHtml.toLowerCase();
    if (!tableLower.includes("ps_grid-flex") && !tableLower.includes("crse_hist")) continue;
    const firstTrStart = tableLower.indexOf("<tr");
    const firstTrEnd = firstTrStart === -1 ? -1 : tableLower.indexOf("</tr>", firstTrStart);
    if (firstTrStart === -1 || firstTrEnd === -1) continue;
    const headers = extractTableCells(tableHtml.slice(firstTrStart, firstTrEnd), "th").map((h) =>
      h.toLowerCase().trim(),
    );
    const colOf = (re: RegExp) => headers.findIndex((h) => re.test(h));
    const iCourse = colOf(/^(?:course(?:\s+code)?|cours)$/);
    const iTerm = colOf(/^(?:term|session|trimestre)$/);
    const iGrade = colOf(/^(?:grade|note)$/);
    if (iCourse === -1 || iTerm === -1 || iGrade === -1) continue;
    const iTitle = colOf(/^(?:description|title|course\s+title|titre)$/);
    const iUnits = colOf(/^(?:units|credits|crédits|unités)$/);
    const iStatus = colOf(/^(?:status|statut)$/);
    const iRepeat = colOf(/^(?:repeat(?:\s+code)?|reprise)$/);
    const bodySlice = tableHtml.slice(firstTrEnd + 5);
    const bodyLower = bodySlice.toLowerCase();
    let rPos = 0;
    for (;;) {
      const trStart = bodyLower.indexOf("<tr", rPos);
      if (trStart === -1) break;
      const trEnd = bodyLower.indexOf("</tr>", trStart);
      if (trEnd === -1) break;
      rPos = trEnd + 5;
      const cells = extractTableCells(bodySlice.slice(trStart, trEnd), "td");
      if (cells.length <= Math.max(iCourse, iTerm, iGrade)) continue;
      appendRow({
        course: cells[iCourse] ?? "",
        title: iTitle === -1 ? "" : (cells[iTitle] ?? ""),
        termText: cells[iTerm] ?? "",
        grade: cells[iGrade] ?? "",
        unitsText: iUnits === -1 ? "" : (cells[iUnits] ?? ""),
        status: iStatus === -1 ? "" : (cells[iStatus] ?? ""),
        ...(iRepeat === -1 ? {} : { repeat: cells[iRepeat] ?? "" }),
      });
    }
    if (out.length > 0) return out;
  }
  return out;
}

/**
 * Builds the official transcript from My Course History in one request (Classic or Fluid).
 * Repeat rows marked as a prior attempt are kept for the record but count for neither GPA nor
 * credit, which reproduces the official cumulative GPA. Courses still in progress (no grade) are skipped.
 */
export function parsePeopleSoftCourseHistory(
  html: string,
  rules: PeopleSoftGradingRules,
): TranscriptCourse[] {
  const page = psPage(html);
  const zero = new Set(rules.zeroPointGrades.map((g) => g.toUpperCase()));
  const credit = new Set((rules.creditGrades ?? []).map((g) => g.toUpperCase()));
  const out: TranscriptCourse[] = [];

  for (const id of page.idsMatching(/^CRSE_NAME\$\d+$/)) {
    const r = rowOf(id);
    const courseCode = normalizeCourseCode(page.text(id));
    const termText = page.text(`CRSE_TERM$${r}`);
    const grade = (
      page.text(`CRSE_GRADE$${r}`) || page.text(`win0divDERIVED_SSS_HST_SSR_GRADE_LONG$${r}`)
    ).toUpperCase();
    if (!courseCode || !termText || !grade) continue;
    const statusHtml = page.inner(`win0divCRSE_STATUS$${r}`);
    const status = imageAlt(statusHtml) || stripHtml(statusHtml);
    if (/progress|en cours/i.test(status)) continue;
    const units = parseUnits(page.text(`CRSE_UNITS$${r}`));
    const credits = Number.isFinite(units) && units > 0 ? units : 0;
    const repeat = page.text(`DERIVED_SSS_HST_DESCR45$${r}`) || page.text(`CRSE_REPEAT$${r}`);
    const priorAttempt = /^R\b|prior attempt|tentative ant[ée]rieure/i.test(repeat.trim());
    const term = parsePeopleSoftTerm(termText);

    const scored = priorAttempt
      ? { earnedCredits: 0, gpaHours: 0, qualityPoints: 0 }
      : scorePeopleSoftGrade(grade, credits, rules, zero, credit, /transfer|transf/i.test(status));
    out.push({
      termCode: term?.code ?? termText.slice(0, 24),
      termLabel: (term?.label ?? termText).slice(0, 80),
      courseCode,
      title: (page.text(`CRSE_LINK$${r}`) || courseCode).slice(0, 240),
      finalGrade: grade.slice(0, 24),
      attemptedCredits: credits,
      earnedCredits: scored.earnedCredits,
      gpaHours: scored.gpaHours,
      qualityPoints: scored.qualityPoints,
    });
  }
  return out.length > 0 ? out : parseFluidCourseHistory(html, page, rules, zero, credit);
}

/** Western's academic session dropdown. */
export const PEOPLESOFT_SESSION_FIELD = "DERIVED_AA3_DERIVED_STERM";
/** The "Change" link beside it. The rows only change once this is submitted. */
export const PEOPLESOFT_SESSION_ACTION = "DERIVED_AA2_DERIVED_LINK3";

export interface PeopleSoftSessionOption {
  /** Opaque portal value. It contains the student number, so never log or store it. */
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

function sessionOptions(page: PsPage): PeopleSoftSessionOption[] {
  const options = page.inner(PEOPLESOFT_SESSION_FIELD);
  return [...options.matchAll(/<option\b([^>]*)>([^<]*)/gi)].map(([, attrs, text]) => {
    const value = /\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs!);
    return {
      value: (value?.[1] ?? value?.[2] ?? "").replace(/&amp;/g, "&"),
      label: stripHtml(text!),
      selected: /\sselected(?=[\s=]|$)/i.test(attrs!),
    };
  });
}

/** Sessions the dropdown offers, leaving out blank entries. */
export function parsePeopleSoftSessionOptions(html: string): PeopleSoftSessionOption[] {
  return sessionOptions(psPage(html)).filter((o) => o.value && parsePeopleSoftTerm(o.label));
}

function selectedPeopleSoftSession(page: PsPage): string {
  return sessionOptions(page).find((o) => o.selected)?.label ?? "";
}

/** Reads the declared program tree without opening any transcript or navigation actions. */
export function parsePeopleSoftAcademicProgram(
  html: string,
): Pick<StudentProfile, "program" | "level" | "college"> | null {
  const page = psPage(html);
  if (page.text("app_label") !== "Academic Program") return null;
  const tree = psPage(page.inner("win0divDERIVED_SSSACAD_HTMLAREA1"));
  const entries = tree
    .idsMatching(/^#ICSetFieldSSS_MY_ACAD\.TREECNTRLFIELD1\.S\d+$/)
    .map((id) => tree.text(id));
  const values = (prefix: string, limit: number) => {
    const matching = entries
      .filter((entry) => entry.startsWith(prefix))
      .map((entry) => entry.slice(prefix.length).trim());
    return [...new Set(matching.filter(Boolean))].join(" · ").slice(0, limit);
  };
  const program = values("Degree/M - ", 240);
  const level = values("Career - ", 80);
  const college = values("Program - ", 180);
  return program || level || college
    ? {
        ...(program ? { program } : {}),
        ...(level ? { level } : {}),
        ...(college ? { college } : {}),
      }
    : null;
}

/** Concordia's My Academics shows the declared degree under My Program, separately from
 * the academic requirements report. Continuing Education is a different career and must
 * not be mistaken for the student's degree. Do not infer faculty/major from option names.
 */
export function parseConcordiaAcademicProgram(
  html: string,
): Pick<StudentProfile, "program" | "level" | "college"> | null {
  if (isPeopleSoftNotAuthorized(html)) return null;
  const page = psPage(concordiaStudentCentrePage(html), true);
  const container = page.inner("win0divDERIVED_SSSACAD_SSR_GROUP5");
  // The raw Classic page can put a hidden field or layout label before the heading.
  // Scope the heading check to the exact program group, not the beginning of its text.
  if (!container || !/\bMy Program\b/i.test(stripHtml(container))) return null;
  const treeHtml = psPage(container, true).inner("ACE_DERIVED_SSSACAD_SSR_GROUP5");
  if (!treeHtml) return null;
  const tree = psPage(treeHtml, true);
  // The connector reads the raw Classic PeopleSoft page, not the browser's rendered tree.
  const entries = tree
    .idsMatching(/^#ICSetFieldSSS_MY_ACAD\.TREECNTRLFIELD1\.S\d+$/)
    .map((id) => tree.text(id));
  let institutionSeen = false;
  let current: { level: string; programs: string[] } | undefined;
  const careers: Array<{ level: string; programs: string[] }> = [];
  for (const entry of entries) {
    const match = /^(Institution|Career|Program)\s*-\s*(.*)$/.exec(entry);
    if (!match) {
      if (!entry || /^(?:Institution|Career|Program)\b/i.test(entry)) return null;
      continue;
    }
    const [, label, value] = match;
    if (!value) return null;
    if (label === "Institution") {
      if (institutionSeen || value !== "Concordia University") return null;
      institutionSeen = true;
    } else if (label === "Career") {
      if (!institutionSeen) return null;
      const level = value;
      if (!/^(?:Undergraduate|Graduate|Continuing Education)$/i.test(level)) return null;
      current = { level, programs: [] };
      careers.push(current);
    } else if (label === "Program") {
      if (!current) return null;
      current.programs.push(value);
    }
  }
  const degreeCareers = careers.filter(({ level }) => /^(?:Undergraduate|Graduate)$/i.test(level));
  if (degreeCareers.length !== 1) return null;
  const { level, programs } = degreeCareers[0]!;
  if (programs.length !== 1 || !programs[0] || programs[0].length > 240) return null;
  return { program: programs[0], level };
}

/** Reads Western's published progression figures independently of Hayzen's transcript calculations. */
export function parsePeopleSoftProgression(html: string): StudentProfile["progression"] | null {
  const page = psPage(html);
  const termLabel = selectedPeopleSoftSession(page);
  if (!parsePeopleSoftTerm(termLabel)) return null;
  const percent = (id: string) => {
    const text = page.text(id);
    return /^\d{1,3}(?:\.\d+)?%?$/.test(text) && Number.parseFloat(text) <= 100
      ? Number.parseFloat(text)
      : undefined;
  };
  const termAverage = percent("UWO_GRD_HIST_V2_CUR_GPA$0");
  const cumulativeAverage = percent("UWO_GRD_HIST_V2_CUM_GPA$0");
  const rawDate = page.text("UWO_GRD_HIST_V2_EFFDT$0");
  const effectiveDate = parsePeopleSoftDate(rawDate);
  const reviewCode = page.text("UWO_GRD_HIST_V2_GRADE_REVIEW$0").slice(0, 24);
  if (termAverage === undefined && cumulativeAverage === undefined && !reviewCode) return null;
  return {
    termLabel: termLabel.slice(0, 80),
    ...(effectiveDate ? { effectiveDate } : {}),
    ...(termAverage === undefined ? {} : { termAverage }),
    ...(cumulativeAverage === undefined ? {} : { cumulativeAverage }),
    ...(reviewCode ? { reviewCode } : {}),
  };
}

/** Reads Western's posted grades for the academic session marked selected in the term dropdown. */
export function parsePeopleSoftPostedGrades(
  html: string,
  rules: PeopleSoftGradingRules,
): TranscriptCourse[] | null {
  const page = psPage(html);
  const termLabel = selectedPeopleSoftSession(page);
  const term = parsePeopleSoftTerm(termLabel);
  if (!term) return null;
  const zero = new Set(rules.zeroPointGrades.map((g) => g.toUpperCase()));
  const credit = new Set((rules.creditGrades ?? []).map((g) => g.toUpperCase()));
  return page.idsMatching(/^WSA_ENROLMNT_CRSE_GRADE_OFF\$\d+$/).flatMap((id) => {
    const row = rowOf(id);
    const subject = page.text(`WSA_ENROLMNT_SUBJECT$${row}`).toUpperCase();
    const catalog = page.text(`WSA_ENROLMNT_CATALOG_NBR$${row}`).toUpperCase();
    const grade = page.text(id).toUpperCase();
    const units = parseUnits(page.text(`WSA_ENROLMNT_UNT_TAKEN$${row}`));
    if (!/^[A-Z]{2,10}$/.test(subject) || !/^\d{3,4}[A-Z]?$/.test(catalog) || !grade) return [];
    if (!Number.isFinite(units) || units < 0) return [];
    const attemptedCredits = grade === "WDN" ? 0 : units;
    const courseCode = `${subject} ${catalog}`;
    const repeatCode = page.text(`WSA_ENROLMNT_REPEAT_CODE$${row}`).toUpperCase().slice(0, 24);
    const scored = repeatCode
      ? { earnedCredits: 0, gpaHours: 0, qualityPoints: 0 }
      : scorePeopleSoftGrade(grade, attemptedCredits, rules, zero, credit);
    const percent = /^\d{1,3}(?:\.\d+)?$/.test(grade) && Number(grade) <= 100;
    return [
      {
        termCode: term.code,
        termLabel,
        courseCode,
        title: (page.text(`WSA_ENROLMNT_DESCR$${row}`) || courseCode).slice(0, 240),
        section: page.text(`WSA_ENROLMNT_CLASS_SECTION$${row}`).slice(0, 24),
        finalGrade: percent ? String(Number(grade)) : grade.slice(0, 24),
        ...(repeatCode ? { repeatCode } : {}),
        attemptedCredits,
        earnedCredits: scored.earnedCredits,
        gpaHours: scored.gpaHours,
        qualityPoints: scored.qualityPoints,
      },
    ];
  });
}

/**
 * Reads the standard View My Grades page for the term it has open, or null when it names no term.
 * Courses without a grade are skipped.
 */
export function parsePeopleSoftTermGrades(
  html: string,
  rules: PeopleSoftGradingRules,
): { readonly term: PeopleSoftTerm; readonly grades: TranscriptCourse[] } | null {
  const page = psPage(html);
  const term = headerTerm(page);
  if (!term) return null;
  const zero = new Set(rules.zeroPointGrades.map((g) => g.toUpperCase()));
  const credit = new Set((rules.creditGrades ?? []).map((g) => g.toUpperCase()));
  const rowsPerCode = new Map<string, number>();
  const grades = page.idsMatching(/^STDNT_ENRL_SSV1_CRSE_GRADE_OFF\$\d+$/).flatMap((id) => {
    const row = rowOf(id);
    // The code is a link (CLS_LINK$0) or plain text (CLS_LINK$span$0). The box around it keeps one id.
    const courseCode = normalizeCourseCode(page.text(`win0divCLS_LINK$${row}`));
    if (!courseCode) return [];
    // Two topics taken in one term share a code. A section keeps the second from replacing the first.
    const nth = (rowsPerCode.get(courseCode) ?? 0) + 1;
    rowsPerCode.set(courseCode, nth);
    const grade = page.text(id).toUpperCase();
    if (!grade) return [];
    const units = parseUnits(page.text(`STDNT_ENRL_SSV1_UNT_TAKEN$${row}`));
    const credits =
      Number.isFinite(units) && units > 0 && countsInAverage(courseCode, rules) ? units : 0;
    return [
      {
        termCode: term.code,
        termLabel: term.label,
        courseCode,
        ...(nth > 1 ? { section: String(nth) } : {}),
        title: (page.text(`CLASS_TBL_VW_DESCR$${row}`) || courseCode).slice(0, 240),
        finalGrade: grade.slice(0, 24),
        attemptedCredits: credits,
        ...scorePeopleSoftGrade(grade, credits, rules, zero, credit),
      },
    ];
  });
  return { term, grades };
}

// ── Student Center holds box ──────────────────────────────────────────────────

/** Reads the standalone Fluid Holds page. An ambiguous or missing list preserves stored holds. */
export function parsePeopleSoftHoldsPage(html: string): StudentHold[] | null {
  const page = psPage(html);
  if (!/^holds$/i.test(page.text("PANEL_TITLElbl"))) return null;
  const grid = psPage(page.inner("win0divSCC_HOLD_VW_FL1$grid$0"));
  const rows = grid.idsMatching(/^HOLD1\$\d+$/);
  const rowCount = /^(\d+) rows?$/i.exec(page.text("win0divSCC_HOLD_VW_FL1rowcnt$0"));
  if (rowCount && Number(rowCount[1]) !== rows.length) return null;
  // Western shows a single placeholder row with no department when the dashboard says "No Active Holds".
  if (
    rows.length === 1 &&
    rows[0] === "HOLD1$0" &&
    rowCount !== null &&
    /^select hold$/i.test(grid.text("HOLD1$0")) &&
    grid.ids.has("SCC_HOLD_VW_FL_DESCR3$56$$0") &&
    !grid.text("SCC_HOLD_VW_FL_DESCR3$56$$0")
  )
    return [];
  const holds: StudentHold[] = [];
  for (const id of rows) {
    const holdType = grid.text(id);
    if (!holdType || /^select hold$/i.test(holdType)) return null;
    const row = rowOf(id);
    const department = grid.text(`SCC_HOLD_VW_FL_DESCR3$56$$${row}`);
    holds.push({
      id: `ps_fluid_hold_${row}`,
      holdType: holdType.slice(0, 180),
      reason: "",
      ...(department ? { originator: department.slice(0, 160) } : {}),
      // The list does not indicate whether the hold blocks registration.
      blocksRegistration: false,
    });
  }
  if (holds.length > 0) return holds;
  const content = page.inner("PT_MAIN");
  return />\s*(?:No (?:Active )?Holds\.?|You (?:have no|do not have any) holds\.?)\s*</i.test(
    content,
  )
    ? []
    : null;
}

/**
 * Reads the Holds box of the Student Center. `[]` when it says there are no holds; `null` when
 * the box is missing, so a failed read never wipes holds Hayzen already knows about.
 * (Only the "No Holds." state is verified live; listed holds are read as the box's text items.)
 */
export function parsePeopleSoftStudentCenterHolds(html: string): StudentHold[] | null {
  const page = psPage(html);
  // The Holds box is its own grid table; older layouts only let us cut from the Holds link to the To Do link.
  let region = page.inner("ACE_DERIVED_SSS_SCL_LS_PORT_HOLDS_LINK");
  if (!region) {
    const start = page.ids.get("DERIVED_SSS_SCL_LS_PORT_HOLDS_LINK");
    const end =
      page.ids.get("win0divDERIVED_SSS_SCL_LS_PORT_TODO_LINK") ??
      page.ids.get("DERIVED_SSS_SCL_LS_PORT_TODO_LINK");
    if (!start || !end || end.openEnd <= start.openEnd) return null;
    region = html.slice(start.openEnd, end.openEnd);
  }
  const text = stripHtml(region);
  if (!text) return null;
  if (/\bNo Holds\b|Aucune retenue/i.test(text)) return [];

  const items: string[] = [];
  const leafRe = /<(span|a)\b[^>]*>([^<]{2,200})<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = leafRe.exec(region)) !== null) {
    const t = stripHtml(m[2]!);
    if (!t || /^(?:holds?|retenues?|description|details|détails|go to|aller à)$/i.test(t)) continue;
    if (!items.includes(t)) items.push(t);
  }
  // Text but no recognizable hold rows: keep what Hayzen already has rather than clearing it.
  if (items.length === 0) return null;
  return items.slice(0, 20).map((t, i) => ({
    id: `ps_hold_${i}_${t
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .slice(0, 60)}`,
    holdType: t.slice(0, 180),
    reason: "",
    blocksRegistration: true,
  }));
}

/**
 * Only in-progress rows are registrations. Planned and shopping-cart rows are not.
 * `null` means the page has no history rows, which says nothing about registrations.
 */
export function sheridanRegistrations(html: string) {
  const page = psPage(html);
  const statusIds = page.idsMatching(/^win\d+divDERIVED_SSS_HST_SSR_STATUS_LONG\$\d+$/);
  if (statusIds.length === 0) return null;
  const titles = new Map(
    page
      .idsMatching(/^DERIVED_SSS_HST_SSR_CLASSNAME_LONG(?:\$\d+\$)?\$\d+$/)
      .map((id) => [rowOf(id), id]),
  );
  return statusIds.flatMap((id) => {
    if (!/^in progress$/i.test((imageAlt(page.inner(id)) || page.text(id)).trim())) return [];
    const row = rowOf(id);
    const code = page.text(`SSR_CLASS_BTN$${row}`).trim().replace(/\s+/g, " ");
    const term = parsePeopleSoftTerm(
      page.text(id.replace("DERIVED_SSS_HST_SSR_STATUS_LONG", "DERIVED_SSR_FL_SS_MESSAGE_LONG")),
    );
    if (!term || !code || code.length > 40) return [];
    return [
      { term: term.label, code, name: (page.text(titles.get(row) ?? "") || code).slice(0, 240) },
    ];
  });
}

/** Fluid Course History includes shopping-cart and unfinished rows alongside final results. */
export function parseSheridanCourseHistory(
  html: string,
  rules: PeopleSoftGradingRules,
): TranscriptCourse[] {
  const page = psPage(html);
  const zero = new Set(rules.zeroPointGrades);
  const credit = new Set(rules.creditGrades);
  const courses: TranscriptCourse[] = [];
  const names = new Map<string, string>();
  for (const id of page.idsMatching(/^DERIVED_SSS_HST_SSR_CLASSNAME_LONG(?:\$\d+\$)?\$\d+$/))
    names.set(rowOf(id), id);
  const statusIds = page.idsMatching(/^win\d+divDERIVED_SSS_HST_SSR_STATUS_LONG\$\d+$/);
  for (const id of statusIds) {
    const row = rowOf(id);
    const status = imageAlt(page.inner(id)) || page.text(id);
    if (!isTakenStatus(status)) continue;
    const transfer = /transf/i.test(status);
    const courseCode = page.text(`SSR_CLASS_BTN$${row}`).trim().replace(/\s+/g, " ");
    const term = parsePeopleSoftTerm(
      page.text(id.replace("DERIVED_SSS_HST_SSR_STATUS_LONG", "DERIVED_SSR_FL_SS_MESSAGE_LONG")),
    );
    const grade =
      page.text(`DERIVED_SSS_HST_CRSE_GRADE_OFF$${row}`).trim().toUpperCase() ||
      (transfer ? "CR" : "");
    const units = parseUnits(page.text(`DERIVED_SSS_HST_UNT_TAKEN$${row}`));
    if (!courseCode || !term || !grade || !Number.isFinite(units) || units < 0) continue;
    const letter =
      /^\d{1,3}(?:\.\d+)?$/.test(grade) && Number(grade) <= 100
        ? universityLetterGrade(Number(grade), "sheridan", true)
        : grade;
    const score = transfer
      ? { earnedCredits: units, gpaHours: 0, qualityPoints: 0 }
      : scorePeopleSoftGrade(letter ?? grade, units, rules, zero, credit);
    courses.push({
      termCode: term.code,
      termLabel: term.label,
      courseCode: courseCode.slice(0, 40),
      title: (page.text(names.get(row) ?? "") || courseCode).slice(0, 240),
      finalGrade: grade.slice(0, 24),
      attemptedCredits: units,
      ...score,
    });
  }
  // Sheridan retains all attempts but counts the highest grade once.
  const best = new Map<string, TranscriptCourse>();
  for (const c of courses) {
    if (!c.gpaHours && !c.earnedCredits) continue;
    const prior = best.get(c.courseCode);
    const points = (v: TranscriptCourse) => (v.gpaHours ? v.qualityPoints / v.gpaHours : 0);
    if (
      !prior ||
      points(c) > points(prior) ||
      (points(c) === points(prior) && c.earnedCredits > prior.earnedCredits)
    )
      best.set(c.courseCode, c);
  }
  return courses.map((c) =>
    best.has(c.courseCode) && best.get(c.courseCode) !== c
      ? { ...c, repeatCode: "E", earnedCredits: 0, gpaHours: 0, qualityPoints: 0 }
      : c,
  );
}

/** Sheridan's program CGPA differs from the generic PeopleSoft cumulative and term values. */
export function parseSheridanProgramGrades(html: string): StudentProfile | null {
  const page = psPage(html);
  const gpa = (id: string) => {
    const raw = page.text(id);
    return /^\d(?:\.\d+)?$/.test(raw) && Number(raw) <= 4 ? Number(raw) : undefined;
  };
  const cumulativeGpa = gpa("STATS_ENRL");
  if (cumulativeGpa === undefined || !/Program\s+Cumulative\s+GPA/i.test(html)) return null;
  return {
    registrationWindows: [],
    gpaScale: 4,
    cumulativeGpa,
    professionalGpa: gpa("DERIVED_SSS_GRD_SN_SSS_UNIT_DISP"),
    breadthGpa: gpa("DERIVED_SSS_GRD_SN_SSS_UNIT_DISP2"),
  };
}

// Fluid Academic Progress lists semesters separately from the course detail grid.
// Only use explicit status text on the same overview row. A missing status is
// not evidence of an unmet requirement, and a partial report must not replace a full one.
function fluidSemesterRequirements(page: PsPage): Omit<DegreeAuditSummary, "runDate"> | null {
  const rows = new Set(page.idsMatching(/^DERIVED_SAA_FL_SAA_DESCR80\$(?:span\$)?\d+$/).map(rowOf));
  if (!rows.size) return null;
  if (rows.size > 60) return { requirements: [] };
  const programs: Array<
    Pick<DegreeAuditSummary, "program" | "unitsCompletedPercent" | "coursesCompletedPercent">
  > = [];
  const requirements: DegreeAuditRequirement[] = [];
  for (const row of rows) {
    const field = (name: string) =>
      page.text(`DERIVED_SAA_FL_${name}$${row}`) || page.text(`DERIVED_SAA_FL_${name}$span$${row}`);
    const title = field("SAA_DESCR80");
    if (/^[A-Z0-9]{3,10}\s+-\s+\S/.test(title)) {
      const labels = [field("SAA_DESCR1"), field("SAA_DESCR2")];
      const progress = (name: string) => {
        for (const label of labels) {
          const match = /^(Units|Courses) Completed\s+(\d{1,3}(?:\.\d+)?)%$/i.exec(label);
          if (match && match[1]?.toLowerCase() === name && Number(match[2]) <= 100)
            return Number(match[2]);
        }
        return undefined;
      };
      programs.push({
        program: title.slice(0, 240),
        unitsCompletedPercent: progress("units"),
        coursesCompletedPercent: progress("courses"),
      });
      continue;
    }
    if (!/\bsemester\b/i.test(title)) continue;
    const label = field("DESCR").trim().toLowerCase().replace(/\s+/g, " ");
    if (label !== "satisfied" && label !== "not satisfied") return { requirements: [] };
    requirements.push({
      title: title.replace(/\bElectiv$/i, "Elective").slice(0, 240),
      status: label === "satisfied" ? "complete" : "incomplete",
      remainingCourses: [],
    });
  }
  return { requirements, ...(programs.length === 1 ? programs[0] : {}) };
}

// ── My Academic Requirements (SAA_SS_DPR_ADB, after "Expand All") ─────────────

const CONCORDIA_CAREER_FIELD = /^DERIVED_SAA_DPR_SSR_STDNT_INSTCAR(?:\$\d+\$?)?$/;

function auditAttr(tag: string, name: string): string {
  return (
    new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i")
      .exec(tag)
      ?.slice(1)
      .find((v) => v !== undefined) ?? ""
  );
}

function auditDisabled(tag: string): boolean {
  return /(?:^|\s)disabled(?:\s|=|>|$)/i.test(tag) || auditAttr(tag, "aria-disabled") === "true";
}

/** Use only the complete win0 form, or a fragment returned without a form. */
export function concordiaStudentCentrePage(html: string): string {
  const page = removeElementBlocks(removeElementBlocks(html, "style"), "script").replace(
    /<!--[\s\S]*?(?:-->|$)/g,
    "",
  );
  if (!/<form\b/i.test(page)) return page;
  for (const form of elementBlocks(page, "form")) {
    if (/\sname\s*=\s*(?:"win0"|'win0'|win0(?=\s|$))/i.test(form.attrs))
      return page.slice(form.start, form.end);
  }
  return "";
}

export function findConcordiaAuditExpandAction(html: string): string | null {
  for (const [tag] of html.matchAll(/<input\b[^<>]*>/gi)) {
    const id = auditAttr(tag, "id");
    if (
      /^DERIVED_SAA_DPR_SSS_EXPAND_ALL(?:\$\d+\$?)?$/.test(id) &&
      !auditDisabled(tag) &&
      /\btype\s*=\s*["']?button\b/i.test(tag)
    )
      return id;
  }
  return null;
}

/** Structural marker, independent of the translated instructions or whether a report is open. */
export function hasConcordiaAuditCareerSelector(html: string): boolean {
  return Array.from(html.matchAll(/<select\b([^>]*)>/gi)).some((m) =>
    [auditAttr(m[1]!, "name"), auditAttr(m[1]!, "id")].some((v) => CONCORDIA_CAREER_FIELD.test(v)),
  );
}

/** Concordia asks students to choose an institution/career before generating a report.
 * A default selection is not a student choice in Hayzen. Only a single known degree-bearing
 * option may be used, ignoring the explicit Continuing Education option and the placeholder.
 */
export function parseConcordiaAuditCareer(html: string): {
  readonly field: string;
  readonly value: string;
  readonly selectAction: string | null;
  readonly alreadySelected: boolean;
} | null {
  const safe = (name: string) => /^[A-Za-z0-9_$#-]+$/.test(name) && !PROTOTYPE_KEYS.has(name);
  const found = [];
  for (const match of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
    const tag = match[1]!;
    const field = auditAttr(tag, "name") || auditAttr(tag, "id");
    if (!CONCORDIA_CAREER_FIELD.test(field)) continue;
    if (!safe(field) || auditDisabled(tag)) return null;
    const options = Array.from(
      match[2]!.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi),
      (o) => ({
        value: auditAttr(o[1]!, "value"),
        label: stripHtml(o[2]!).trim(),
        selected: /(?:^|\s)selected(?:\s|=|$)/i.test(o[1]!),
        disabled: auditDisabled(o[1]!),
      }),
    );
    const choices = [];
    for (const option of options) {
      // Concordia's actual prompt uses the nonempty CONCUYMSC value. Recognize it
      // only with the exact prompt label; it is not an academic career.
      const placeholderLabel =
        /^(?:You must select a career to continue|Select (?:a )?career)(?:[.…]|&hellip;)*$/i.test(
          option.label,
        );
      if (
        (/^(?:|0|-1)$/.test(option.value.trim()) && (!option.label || placeholderLabel)) ||
        (option.value === "CONCUYMSC" && placeholderLabel)
      )
        continue;
      if (/Concordia University\s*>\s*Continuing Education\s*$/i.test(option.label)) continue;
      if (
        !safe(option.value) ||
        option.disabled ||
        !/Concordia University\s*>\s*(?:Undergraduate|Graduate)\s*$/i.test(option.label)
      )
        return null;
      choices.push(option);
    }
    if (choices.length !== 1 || options.filter((o) => o.selected).length > 1) return null;
    const choice = choices[0]!;
    const onchange = auditAttr(tag, "onchange");
    const id = auditAttr(tag, "id") || field;
    // A PeopleSoft onchange submit uses the field's own action. Do not execute page JavaScript.
    const selectAction =
      !choice.selected &&
      /submitAction_win\d+\s*\(/i.test(onchange) &&
      CONCORDIA_CAREER_FIELD.test(id)
        ? id
        : null;
    found.push({ field, value: choice.value, selectAction, alreadySelected: choice.selected });
  }
  return found.length === 1 ? found[0]! : null;
}

/** Only an enabled Generate / Generate Report control is allowed on the career-selection page. */
export function findConcordiaAuditGenerateAction(html: string): string | null {
  const actions = new Set<string>();
  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\btype\s*=\s*["']?(?:button|submit)\b/i.test(tag) || auditDisabled(tag)) continue;
    if (!/^Generate(?: Report)?$/i.test(stripHtml(auditAttr(tag, "value")))) continue;
    const action = auditAttr(tag, "id");
    if (/^DERIVED_SAA_DPR_SSS_PB_CHANGE(?:\$\d+\$?)?$/.test(action)) actions.add(action);
  }
  for (const m of html.matchAll(/<(?:a|button)\b([^>]*)>([\s\S]*?)<\/(?:a|button)>/gi)) {
    if (auditDisabled(m[1]!) || !/^Generate(?: Report)?$/i.test(stripHtml(m[2]!))) continue;
    const action = auditAttr(m[1]!, "id");
    if (/^DERIVED_SAA_DPR_SSS_PB_CHANGE(?:\$\d+\$?)?$/.test(action)) actions.add(action);
  }
  return actions.size === 1 ? Array.from(actions)[0]! : null;
}

/** A report that still has collapsed sections must not overwrite the previously synced audit. */
export function hasCollapsedPeopleSoftAuditSections(html: string): boolean {
  return Array.from(html.matchAll(/<a\b[^<>]*>/gi)).some(
    ([tag]) =>
      /^DERIVED_SAA_DPR_GROUPBOX\d\$\d+$/i.test(auditAttr(tag, "name") || auditAttr(tag, "id")) &&
      (/^(?:Expand|Développer).*?section\s+/i.test(auditAttr(tag, "title")) ||
        /\bPTEXPAND_ARROW\b/i.test(auditAttr(tag, "class"))),
  );
}

interface AdvisementEvent {
  readonly at: number;
  readonly kind: "group" | "sub" | "status" | "units" | "course";
  readonly text: string;
  readonly row?: string;
}

/**
 * Turns PeopleSoft's Academic Advisement report into the same summary the uAchieve parser gives:
 * one requirement per leaf section (prefixed with its parent group), with units required/taken
 * and, for unmet ones, the listed courses the student has not taken yet. Needs the page after
 * "Expand All": satisfied groups are otherwise collapsed and carry no status.
 */
export function parsePeopleSoftAcademicRequirements(
  html: string,
  sourceId?: SourceId,
  options: { readonly inferStatusFromCreditProgress?: boolean } = {},
): DegreeAuditSummary {
  if (options.inferStatusFromCreditProgress) html = concordiaStudentCentrePage(html);
  const page = psPage(html);
  const semesters = fluidSemesterRequirements(page);
  if (semesters !== null) {
    return {
      runDate: new Date().toISOString().slice(0, 10),
      ...semesters,
      ...(sourceId ? { sourceId } : {}),
    };
  }
  const events: AdvisementEvent[] = [];
  const lowerHtml = options.inferStatusFromCreditProgress ? html.toLowerCase() : "";
  const push = (re: RegExp, f: (m: RegExpExecArray) => AdvisementEvent | null) => {
    for (const m of html.matchAll(new RegExp(re.source, `${re.flags.replace("g", "")}g`))) {
      const ev = f(m as RegExpExecArray);
      if (ev) events.push(ev);
    }
  };
  push(/<a\b[^<>]*>/i, (m) => {
    const group = /\sname\s*=\s*(['"])DERIVED_SAA_DPR_GROUPBOX(\d)\$\d+\1/i.exec(m[0]);
    if (!group) return null;
    const title = /\stitle\s*=\s*(?:'([^']*)'|"([^"]*)")/i.exec(m[0]);
    const section = /^(?:Expand|Collapse|Développer|Réduire).*?section\s+(.+)$/is.exec(
      title?.[1] ?? title?.[2] ?? "",
    );
    if (!section) return null;
    return { at: m.index, kind: group[2] === "1" ? "group" : "sub", text: stripHtml(section[1]!) };
  });
  if (options.inferStatusFromCreditProgress) {
    // Only treat a status at the start of a block as authoritative, not an inline legend.
    const statusEvent = (at: number, text: string): AdvisementEvent | null => {
      const parsed =
        /^(?:Status\s*:\s*)?((?:Not\s+)?Satisfied|Non\s+satisfait|Satisfait)(?:\s*[:–—-]\s*(.*)|\s*$)/i.exec(
          text,
        );
      return parsed
        ? {
            at,
            kind: "status",
            text: `${/not|non/i.test(parsed[1]!) ? "no" : "yes"}|${parsed[2] ?? ""}`,
          }
        : null;
    };
    push(
      /<(p|div|td)\b[^>]*>\s*(?:(?:<span\b[^>]*>|<strong\b[^>]*>|<b\b[^>]*>)\s*)*(?:Status\s*:\s*)?(?:Not(?:\s|&nbsp;)+Satisfied|Non(?:\s|&nbsp;)+satisfait|Satisfied|Satisfait)\b/i,
      (m) => {
        const end = lowerHtml.indexOf(`</${m[1]!.toLowerCase()}>`, m.index + m[0].length);
        if (end < 0 || end - m.index >= 4000) return null;
        const event = statusEvent(m.index, stripHtml(html.slice(m.index, end)));
        // A bare “Satisfied” table cell may be a course status, not a requirement status.
        if (m[1]!.toLowerCase() === "td" && event?.text === "yes|") return null;
        return event;
      },
    );
    push(/<li\b[^>]*>([\s\S]*?)(?=<\/li>|<li\b|<\/ul>|<\/ol>)/i, (m) => {
      const line = /^(?:Units|Credits|Unités)\s*:\s*(.*)$/i.exec(stripHtml(m[1]!));
      return line ? { at: m.index, kind: "units", text: line[1]! } : null;
    });
  } else {
    push(
      /<strong>\s*((?:Not\s+)?Satisfied|Non\s+satisfait|Satisfait)\s*:[\s\S]{0,40}?<\/strong>([^<]{0,300})/i,
      (m) => ({
        at: m.index,
        kind: "status",
        text: `${/not|non/i.test(m[1]!) ? "no" : "yes"}|${stripHtml(m[2]!)}`,
      }),
    );
    push(/<li>\s*(?:Units|Unités)\s*:([^<]{0,160})/i, (m) => ({
      at: m.index,
      kind: "units",
      text: stripHtml(m[1]!),
    }));
  }
  push(/\bid\s*=\s*(['"])CRSE_NAME\$span\$(\d+)\1/, (m) => ({
    at: m.index,
    kind: "course",
    text: "",
    row: m[2]!,
  }));
  events.sort((a, b) => a.at - b.at);

  interface Section {
    kind: "group" | "sub";
    group: string;
    title: string;
    at: number;
    satisfied?: boolean;
    inferred?: boolean;
    creditLinePresent?: boolean;
    conflictingCredits?: boolean;
    courseEventSeen?: boolean;
    partialCourses?: boolean;
    otherConstraint?: boolean;
    summary?: string;
    units?: { required: number; taken: number; needed: number; explicitProgress: boolean };
    courses: Array<{ code: string | null; units: number; state: "taken" | "in_progress" | "open" }>;
  }
  const sections: Section[] = [];
  let group = "";
  let current: Section | null = null;
  const stripId = (t: string) => t.replace(/\s*\(#\s*\d+\)\s*$/, "").trim();
  for (const ev of events) {
    if (ev.kind === "group" || ev.kind === "sub") {
      if (ev.kind === "group") group = stripId(ev.text);
      current = { kind: ev.kind, group, title: stripId(ev.text), at: ev.at, courses: [] };
      sections.push(current);
    } else if (!current) {
      continue;
    } else if (
      ev.kind === "status" &&
      (current.satisfied === undefined ||
        (options.inferStatusFromCreditProgress && ev.text.startsWith("no|")))
    ) {
      const [flag, summary] = ev.text.split(/\|(.*)/s);
      // The section label precedes its course grid. Never upgrade a requirement from row status.
      if (options.inferStatusFromCreditProgress && flag === "yes" && current.courseEventSeen)
        continue;
      current.satisfied = flag === "yes";
      if (summary) current.summary = summary;
    } else if (ev.kind === "units" && (!current.units || options.inferStatusFromCreditProgress)) {
      current.creditLinePresent = true;
      const explicit = options.inferStatusFromCreditProgress
        ? /^(\d+(?:[.,]\d+)?)\s+(?:required|requis(?:es)?)\s*[,;]\s*(\d+(?:[.,]\d+)?)\s+(?:taken|earned|obtenu(?:es|s)?)\s*[,;]\s*(\d+(?:[.,]\d+)?)\s+(?:needed|remaining|restant(?:es|s)?)[.\s]*$/i.exec(
            ev.text,
          )
        : null;
      if (explicit) {
        const required = parseUnits(explicit[1]!);
        const taken = parseUnits(explicit[2]!);
        const needed = parseUnits(explicit[3]!);
        const consistent =
          [required, taken, needed].every(Number.isFinite) &&
          required > 0 &&
          taken >= 0 &&
          needed >= 0 &&
          Math.abs(Math.max(0, required - taken) - needed) < 0.01;
        if (
          !consistent ||
          (current.units &&
            (current.units.required !== required ||
              current.units.taken !== taken ||
              current.units.needed !== needed))
        ) {
          current.conflictingCredits = true;
        } else if (!current.conflictingCredits) {
          current.units = { required, taken, needed, explicitProgress: true };
        }
      } else if (options.inferStatusFromCreditProgress) {
        current.conflictingCredits = true;
      } else {
        const nums = [...ev.text.matchAll(/(\d+(?:[.,]\d+)?)/g)].map((x) => parseUnits(x[1]!));
        if (nums.length < 3) continue;
        current.units = {
          required: nums[0]!,
          taken: nums[1]!,
          needed: nums[2]!,
          explicitProgress: false,
        };
      }
    } else if (ev.kind === "course" && ev.row) {
      current.courseEventSeen = true;
      const code = normalizeCourseCode(page.text(`CRSE_NAME$span$${ev.row}`));
      const alt = imageAlt(page.inner(`win0divCRSE_STAT$${ev.row}`));
      const inProgress = /progress|en cours/i.test(alt);
      if (!code && !(options.inferStatusFromCreditProgress && inProgress)) continue;
      const units = parseUnits(page.text(`CRSE_UNITS$${ev.row}`));
      current.courses.push({
        code,
        units: Number.isFinite(units) ? units : 0,
        // "Planned" (Planifié) and any other legend icon still count as not taken.
        state: inProgress ? "in_progress" : isTakenStatus(alt) ? "taken" : "open",
      });
    }
  }

  const leafSections = sections.filter((s, i) => {
    if (options.inferStatusFromCreditProgress) {
      const fragment = html.slice(s.at, sections[i + 1]?.at ?? html.length);
      const text = stripHtml(fragment);
      // Guard an explicit negative even if the portal wraps it in an unfamiliar element.
      if (/\b(?:not satisfied|non satisfait)\b/i.test(text)) {
        s.satisfied = false;
        s.summary ??= "The official report indicates this requirement is not satisfied.";
      }
      s.otherConstraint =
        Array.from(fragment.matchAll(/<li\b[^>]*>([\s\S]*?)(?=<\/li>|<li\b|<\/ul>|<\/ol>)/gi)).some(
          (match) =>
            /^(?:GPA|Courses?|Minimum|Average|Moyenne|Cours)\b/i.test(stripHtml(match[1]!)),
        ) ||
        /\b(?:minimum\s+(?:grade\b|[^.]{0,80}\bGPA)|GPA\s+[^.]{0,80}\bnot met|additional conditions?\s+not met)\b/i.test(
          text,
        );
      // PeopleUX may paginate in the browser with all rows present in the raw response.
      // Only label it partial when an actual range advertises more rows than we received.
      s.partialCourses = Array.from(text.matchAll(/\b(\d+)\s*[-–]\s*(\d+)\s+of\s+(\d+)\b/gi)).some(
        (range) => Number(range[3]) > s.courses.length,
      );
      if (s.conflictingCredits) {
        delete s.units;
        if (s.satisfied === true) {
          s.satisfied = false;
          s.summary = "The official credit progress could not be verified; check Student Centre.";
        }
      }
      if (s.satisfied === true && s.units && s.units.needed > 0) {
        s.satisfied = false;
        s.summary =
          "The report's status conflicts with its remaining credits; check Student Centre.";
      }
    }
    if (s.satisfied === undefined) {
      // Concordia often publishes only the credit progress line. It is authoritative for the
      // numeric requirement, but do not infer anything from a heading or ambiguous counts alone.
      if (!options.inferStatusFromCreditProgress) return false;
      if (!s.units?.explicitProgress) {
        if (!s.creditLinePresent) return false;
        s.satisfied = false;
        s.summary = "The official credit progress could not be verified; check Student Centre.";
        return !(s.kind === "group" && sections[i + 1]?.kind === "sub");
      }
      s.inferred = true;
      s.satisfied =
        s.units.needed === 0 &&
        s.units.taken >= s.units.required &&
        !s.otherConstraint &&
        !s.partialCourses &&
        !s.courses.some((c) => c.state === "in_progress");
      s.summary = s.satisfied
        ? "Credit target met according to the official report; verify any additional conditions."
        : s.units.needed === 0
          ? "Credit target met, but completion of this requirement is not confirmed."
          : "Remaining credits according to the official report.";
    }
    // A group heading whose own status merely restates its sub-requirements is skipped.
    const next = sections[i + 1];
    return !(s.kind === "group" && next?.kind === "sub");
  });

  const listed = options.inferStatusFromCreditProgress ? leafSections : leafSections.slice(0, 60);
  const requirements: DegreeAuditRequirement[] = listed.map((s) => {
    const inProgressUnits = s.courses
      .filter((c) => c.state === "in_progress")
      .reduce((n, c) => n + c.units, 0);
    const status: DegreeAuditRequirement["status"] = s.satisfied
      ? "complete"
      : inProgressUnits > 0 &&
          s.units &&
          inProgressUnits >= s.units.needed &&
          (!options.inferStatusFromCreditProgress ||
            (!s.otherConstraint && (s.units.needed > 0 || s.inferred)))
        ? "in_progress"
        : "incomplete";
    const childTitle = s.title
      .replace(/\s*\(([^)]*)\)\s*$/, (whole, inner: string) =>
        s.group.includes(inner) ? "" : whole,
      )
      .trim();
    const title =
      s.kind === "group" || childTitle === s.group
        ? s.group
        : `${s.group} · ${childTitle || s.title}`;
    const candidates = [
      ...new Set(s.courses.flatMap((c) => (c.state === "open" && c.code ? [c.code] : []))),
    ];
    const summary = [
      s.summary,
      options.inferStatusFromCreditProgress &&
      status !== "complete" &&
      (s.partialCourses || candidates.length > 12)
        ? "The listed courses may be incomplete; check Student Centre for all options."
        : undefined,
    ]
      .filter(Boolean)
      .join(" ");
    return {
      title: title.slice(0, 240),
      status,
      ...(s.units ? { requiredCredits: s.units.required, earnedCredits: s.units.taken } : {}),
      ...(summary ? { summary: summary.slice(0, 500) } : {}),
      remainingCourses: status === "complete" ? [] : candidates.slice(0, 12),
    };
  });

  const total = options.inferStatusFromCreditProgress
    ? undefined
    : leafSections.find((s) => /total units|total des unités/i.test(s.title))?.units;
  const stampId = page.idsMatching(/RPT_DTTM_STAMP$/)[0];
  const runDate = stampId
    ? parsePeopleSoftDate(page.text(stampId).split(/\s+/)[0] ?? "")
    : undefined;
  return {
    runDate: runDate ?? new Date().toISOString().slice(0, 10),
    ...(total ? { earnedCredits: total.taken, requiredCredits: total.required } : {}),
    requirements,
    ...(sourceId ? { sourceId } : {}),
  };
}
