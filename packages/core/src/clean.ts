import type { AssessmentKind } from "@hayzen/contracts";

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Brightspace/Banner course names carry section, delivery and term noise: keep the human course name. */
export function cleanCourseTitle(raw: string, code = ""): string {
  let t = raw.replace(/\s+/g, " ").trim();
  t = t.replace(/\s*\[[^\]]*\]\s*$/, "");
  t = t.replace(/^(merged?|combined)\s+/i, "");
  t = t.replace(
    /\s*\((?:LEC|LAB|TUT|SEM|DIS|PA|ONL|BLD|HYB|STU|WRK|IND|THE|REM|LECTURE|LABORATORY|TUTORIAL)\)\s*/gi,
    " ",
  );
  t = t.replace(
    /\s*\b(?:Fall|Winter|Summer|Spring|Automne|Hiver|Été|Printemps)\s+(?:Term\s+)?\d{4}\b.*$/i,
    "",
  );
  t = t.replace(/\s*\(\d{4}[^)]*\)\s*$/, "");
  const compact = code.replace(/\s+/g, "");
  const codePattern = compact
    ? (() => {
        const split = /^([A-Za-z]+)(\d+)(.*)$/.exec(compact);
        const body = split
          ? `${escapeRegExp(split[1]!)}\\s?${escapeRegExp(split[2]!)}${escapeRegExp(split[3] ?? "")}`
          : escapeRegExp(compact);
        return new RegExp(`^${body}(?:[LT]\\d+[A-Z]?|[A-Z]?\\d?)\\b`, "i");
      })()
    : /^[A-Z]{3,4}\s?\d{4}(?:[LT]\d+[A-Z]?|[A-Z]?\d?)\b/i;
  t = t.replace(codePattern, "").trim();
  t = t.replace(/^(?:[A-Z]\d?(?::[A-Z]\d?)+|[A-Z]\d{0,2}|[A-Z]\d{2})\s+(?=\S)/, "");
  t = t.replace(/^[-–:·\s]+|[-–:·\s]+$/g, "").trim();
  return t.length >= 3 ? t : raw.trim();
}

const BOILERPLATE =
  /\b(?:upload|place|submit|submission|drop ?box|hand[- ]?in|solution|deposit|dépôt|remise)\b/i;
const NUMBERED =
  /\b(assignment|assn|lab(?:oratory)?|quiz|project|report|homework|hw|problem set|pset|test|midterm|deliverable|milestone|tutorial|devoir|laboratoire|examen)\s*#?\s*(\d+[a-z]?)\b/i;
const TERM_TAG =
  /(?:[\s_]*[([]?\b(?:[FWS][23]\d|(?:Fall|Winter|Summer|Spring|Automne|Hiver|Été)[\s_]*(?:20)?[23]\d)\b[)\]]?|\s*[_(]\s*20[23]\d\)?)[\s_.\-–]*$/i;

export function tidyTitle(raw: string): string {
  let t = raw.replace(/\s+/g, " ").trim();
  const dropTerm = () => {
    for (let i = 0; i < 3 && TERM_TAG.test(t); i++) {
      const next = t.replace(TERM_TAG, "");
      if (next.length < 3) break;
      t = next;
    }
  };
  dropTerm();
  t = t.replace(
    /\b(Lab|Assignment|Quiz|Test|Lecture|Tutorial|Exercise|Week|Unit|Chapter|Module)(\d)/gi,
    "$1 $2",
  );
  t = t
    .replace(/^([A-Za-z][\w-]*(?: [A-Za-z][\w-]*)?\s*#?\s*\d+[a-z]?)\s*_+\s*(?=\S)/, "$1: ")
    .replace(/\s*_+\s*/g, " ");
  dropTerm();
  t = t.replace(/^(.{0,40}?\d+[a-z]?)\s*:\s*(?=[A-Za-z])/, "$1: ");
  return t.replace(/^[-–:·\s]+|[-–:·\s]+$/g, "").trim() || raw.trim();
}

/** "Assignment 1_Place to Upload Your Complete Solution" -> "Assignment 1". */
export function cleanAssessmentTitle(raw: string): string {
  const stripped =
    raw
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[A-Z]{3,4}\s?\d{4}[A-Z]?\s*[-–:]\s*(?=\S)/, "") || raw.trim();
  const t = tidyTitle(stripped);
  if (!BOILERPLATE.test(t)) return t;
  const match = t.match(NUMBERED);
  if (match && match[1] && match[2]) {
    const lower = match[1].toLowerCase();
    const word =
      lower === "hw"
        ? "Homework"
        : lower === "assn"
          ? "Assignment"
          : match[1].charAt(0).toUpperCase() + match[1].slice(1).toLowerCase();
    return `${word} ${match[2].toUpperCase()}`;
  }
  const head = (t.split(/\s*[_:|–—]\s*|\s+-\s+/)[0] ?? "").trim();
  return head.length >= 3 && !BOILERPLATE.test(head) ? head : t;
}

export function inferAssessmentKind(title: string): AssessmentKind {
  if (/\b(?:exam|midterm|mid-term|test|final|examen)\b/i.test(title)) return "Exam";
  if (/\b(?:quiz|wooclap|tophat|top hat)\b/i.test(title)) return "Quiz";
  if (/\blab(?:oratory)?\b|laboratoire/i.test(title)) return "Lab";
  if (/\b(?:project|report|deliverable|milestone|presentation|proposal)\b/i.test(title))
    return "Project";
  return "Assignment";
}

/** Strip HTML tags and decode basic entities to readable plain text (used for Brightspace bodies). */
export function htmlToPlainText(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
