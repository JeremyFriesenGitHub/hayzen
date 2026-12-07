import type { Assessment } from "@hayzen/contracts";
import { dueSortKeyMs } from "./time.js";

/**
 * Brightspace "Work To Do" (`/d2l/api/le/{v}/content/myItems/`) reports, per student, whether each
 * dropbox and quiz was completed (`DateCompleted`). Its `ItemId` is not the folder or quiz id, so
 * items are matched back by org unit, activity type and name (the due date breaks ties).
 */
export type LmsActivityKind = "dropbox" | "quiz";

export interface LmsCompletion {
  readonly orgId: string;
  readonly activity: LmsActivityKind;
  readonly name: string;
  readonly due?: string;
  readonly completedAt?: string;
  readonly exempt: boolean;
}

const ACTIVITY_BY_TYPE: Readonly<Record<number, LmsActivityKind>> = { 3: "dropbox", 4: "quiz" };

const isoOrUndefined = (v: unknown): string | undefined => {
  if (typeof v !== "string" || !v) return undefined;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
};

export function normalizeActivityName(name: string): string {
  return name.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}

/** Parse one page of `content/myItems/`. `next` is the raw `Next` link (absolute URL or path) or null. */
export function parseBrightspaceMyItems(raw: unknown): { readonly items: LmsCompletion[]; readonly next: string | null } {
  const page = raw as { Objects?: unknown; Next?: unknown } | null;
  const rows = Array.isArray(page?.Objects) ? (page.Objects as unknown[]).slice(0, 2000) : [];
  const items: LmsCompletion[] = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const row = r as Record<string, unknown>;
    const activity = typeof row.ActivityType === "number" ? ACTIVITY_BY_TYPE[row.ActivityType] : undefined;
    if (!activity || typeof row.ItemName !== "string" || !row.ItemName.trim()) continue;
    if (row.OrgUnitId == null) continue;
    const due = isoOrUndefined(row.DueDate);
    const completedAt = isoOrUndefined(row.DateCompleted);
    items.push({
      orgId: String(row.OrgUnitId),
      activity,
      name: row.ItemName.slice(0, 300),
      ...(due ? { due } : {}),
      ...(completedAt ? { completedAt } : {}),
      exempt: row.IsExempt === true,
    });
  }
  const next = typeof page?.Next === "string" && page.Next ? page.Next : null;
  return { items, next };
}

export interface CompletionLookup {
  /**
   * `ambiguous` is true when the caller has several folders (or quizzes) with this name in the org
   * unit. Work To Do may list only one of them, so a lone item must then match the due date too, or
   * every same-named folder would inherit its "submitted".
   */
  readonly find: (
    orgId: string,
    activity: LmsActivityKind,
    name: string,
    due?: string,
    ambiguous?: boolean,
  ) => LmsCompletion | undefined;
  readonly size: number;
}

export function createCompletionLookup(items: ReadonlyArray<LmsCompletion>): CompletionLookup {
  const byKey = new Map<string, LmsCompletion[]>();
  for (const item of items) {
    const key = `${item.orgId}|${item.activity}|${normalizeActivityName(item.name)}`;
    const list = byKey.get(key);
    if (list) list.push(item);
    else byKey.set(key, [item]);
  }
  return {
    size: items.length,
    find(orgId, activity, name, due, ambiguous = false) {
      const list = byKey.get(`${orgId}|${activity}|${normalizeActivityName(name)}`);
      if (!list || list.length === 0) return undefined;
      if (list.length === 1 && !ambiguous) return list[0];
      const dueIso = isoOrUndefined(due);
      // Two items with one name: only trust an exact due-date match.
      return dueIso ? list.find((i) => i.due === dueIso) : undefined;
    },
  };
}

/** Turn an LMS-provided `Next` link into a same-origin path, or null when it points anywhere else. */
export function sameOriginNextPath(next: string, origin: string): string | null {
  try {
    const url = new URL(next, origin);
    if (url.origin !== new URL(origin).origin) return null;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

/** Unread feedback and discussion counts from `/{orgUnitId}/updates/myUpdates`. */
export function parseBrightspaceUpdates(raw: unknown): { readonly unreadFeedback: number; readonly unreadDiscussions: number } | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), 10_000) : 0);
  if (r.UnreadAssignmentFeedback === undefined && r.UnreadDiscussions === undefined) return null;
  return { unreadFeedback: count(r.UnreadAssignmentFeedback), unreadDiscussions: count(r.UnreadDiscussions) };
}

/**
 * Instructor name and email from `classlist/paged/?roleId=…`. Rows whose role is not one of
 * `roleIds` are dropped here so classmates' names and emails never reach the database even if
 * Brightspace ignores the filter.
 */
export function parseBrightspaceInstructors(
  raw: unknown,
  roleIds: ReadonlyArray<number>,
): { readonly instructor?: string; readonly email?: string } {
  const page = raw as { Objects?: unknown } | unknown[] | null;
  const rows = Array.isArray(page) ? page : Array.isArray((page as { Objects?: unknown })?.Objects) ? ((page as { Objects: unknown[] }).Objects) : [];
  const allowed = new Set(roleIds);
  const names: string[] = [];
  let email: string | undefined;
  for (const r of rows.slice(0, 50)) {
    if (!r || typeof r !== "object") continue;
    const row = r as Record<string, unknown>;
    if (typeof row.RoleId !== "number" || !allowed.has(row.RoleId)) continue;
    const name =
      typeof row.DisplayName === "string" && row.DisplayName.trim()
        ? row.DisplayName.trim()
        : [row.FirstName, row.LastName].filter((p): p is string => typeof p === "string" && p.trim() !== "").join(" ");
    if (name && !names.includes(name)) names.push(name);
    if (!email && typeof row.Email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.Email.trim())) {
      email = row.Email.trim().slice(0, 160);
    }
  }
  const instructor = names.slice(0, 3).join(", ").slice(0, 120);
  return { ...(instructor ? { instructor } : {}), ...(email ? { email } : {}) };
}

/** Deep link to a Brightspace dropbox: the submit page while it is open, the assignment list otherwise. */
export function brightspaceDropboxUrl(origin: string, orgId: string, folderId: string, open: boolean): string {
  return open
    ? `${origin}/d2l/lms/dropbox/user/folder_submit_files.d2l?db=${encodeURIComponent(folderId)}&ou=${encodeURIComponent(orgId)}`
    : `${origin}/d2l/lms/dropbox/user/folders_list.d2l?ou=${encodeURIComponent(orgId)}`;
}

export function brightspaceQuizUrl(origin: string, orgId: string, quizId: string): string {
  return `${origin}/d2l/lms/quizzing/user/quiz_summary.d2l?qi=${encodeURIComponent(quizId)}&ou=${encodeURIComponent(orgId)}`;
}

/** Brightspace stamps a hand-in a few seconds after the click, so a minute past due still counts as on time. */
export const LATE_SUBMISSION_GRACE_MS = 60_000;

/**
 * True when the LMS recorded the hand-in after the due time (a date-only due ends at 23:59:59 in its
 * timezone); false when on time; null when there is no submission time or no due date to compare.
 */
export function isSubmittedLate(a: Pick<Assessment, "submittedAt" | "due">): boolean | null {
  if (!a.submittedAt || !a.due) return null;
  const at = Date.parse(a.submittedAt);
  const due = dueSortKeyMs(a.due);
  if (!Number.isFinite(at) || due === Number.MAX_SAFE_INTEGER) return null;
  return at > due + LATE_SUBMISSION_GRACE_MS;
}

/**
 * Merge a freshly synced assessment over the stored one. The LMS wins on everything it reports;
 * what only the student knows survives: their notes, an excusal, a hand-entered score or weight,
 * and a manual "submitted" on items the LMS does not track.
 */
export function mergeSyncedAssessment(prev: Assessment | undefined, fresh: Assessment): Assessment {
  if (!prev) return fresh;
  const lmsGraded = fresh.score !== null || fresh.state === "graded";
  const score = fresh.score ?? prev.score;
  let state = fresh.state;
  if (!lmsGraded) {
    if (prev.state === "excused") state = "excused";
    else if (score !== null) state = "graded";
    else if (!fresh.submissionTracked && prev.state === "submitted") state = "submitted";
  }
  return {
    ...fresh,
    score,
    state,
    weight: fresh.weight ?? prev.weight,
    ...(prev.notes !== undefined ? { notes: prev.notes } : {}),
  };
}
