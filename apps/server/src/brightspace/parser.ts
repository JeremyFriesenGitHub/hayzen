import { createHash } from "node:crypto";
import { z } from "zod";
import type {
  Assessment,
  AssessmentId,
  Course,
  CourseColor,
  CourseId,
  Source,
  SourceId,
  UniversityId,
} from "@hayzen/contracts";
import {
  cleanAssessmentTitle,
  cleanCourseTitle,
  createQuoteAnchor,
  extractCourseCode,
  getUniversity,
  htmlToPlainText,
  inferAssessmentKind,
  isAssessmentMissed,
  isDueAtInPast,
  parseAcademicTerm,
  parseDueAt,
  selectCurrentTermCourses,
  type CurrentTermSelectionOptions,
  type EnrollmentCandidate,
  type SemesterOrgUnit,
} from "@hayzen/core";

const COURSE_COLORS: readonly CourseColor[] = ["denim", "moss", "ochre", "plum", "rose"];

const D2lIdSchema = z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform(String);

function extractRichText(val: unknown): string {
  if (typeof val === "string") return htmlToPlainText(val).slice(0, 20_000);
  const obj = val as { Text?: unknown; Html?: unknown } | null;
  if (typeof obj?.Text === "string" && obj.Text.trim()) return obj.Text.trim().slice(0, 20_000);
  if (typeof obj?.Html === "string") return htmlToPlainText(obj.Html).slice(0, 20_000);
  return "";
}

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export interface ParsedEnrollment extends EnrollmentCandidate {
  readonly orgId: string;
  readonly code: string;
  readonly name: string;
  readonly term: string;
  readonly canAccess: boolean;
  readonly startDate?: string;
  readonly endDate?: string;
  readonly rawName?: string;
  readonly rawCode?: string;
  readonly orgUnitTypeId?: number;
  readonly isActive?: boolean;
  readonly pinDate?: string;
  readonly semesterId?: string;
  readonly hasGradebook?: boolean;
}

const MyEnrollmentsPageSchema = z.object({
  Items: z
    .array(
      z.object({
        OrgUnit: z.object({
          Id: D2lIdSchema,
          Name: z.string(),
          Code: z.string().nullable().optional(),
          Type: z
            .object({
              Id: z.number().int().optional(),
              Code: z.string().nullable().optional(),
              Name: z.string().nullable().optional(),
            })
            .nullable()
            .optional(),
        }),
        Access: z.object({
          CanAccess: z.boolean(),
          IsActive: z.boolean().optional(),
          StartDate: z.string().nullable().optional(),
          EndDate: z.string().nullable().optional(),
        }),
        PinDate: z.string().nullable().optional(),
      }),
    )
    .max(1000),
  PagingInfo: z.object({
    Bookmark: z.string().nullable().optional(),
    HasMoreItems: z.boolean(),
  }),
});

export function parseBrightspaceEnrollments(raw: unknown): {
  readonly enrollments: ParsedEnrollment[];
  readonly bookmark: string;
  readonly hasMore: boolean;
} {
  const page = MyEnrollmentsPageSchema.parse(raw);

  const enrollments: ParsedEnrollment[] = page.Items.filter((item) => item.Access.CanAccess).map(
    ({ OrgUnit: o, Access: a, PinDate }) => {
      const detectedCode = extractCourseCode(o.Name) ?? (o.Code ? extractCourseCode(o.Code) : null);
      const code = (detectedCode || o.Code || `COURSE ${o.Id}`).slice(0, 40);
      const parsedTerm = parseAcademicTerm(o.Name) ?? (o.Code ? parseAcademicTerm(o.Code) : null);
      return {
        orgId: o.Id,
        code,
        name: cleanCourseTitle(o.Name, code).slice(0, 180),
        term: parsedTerm?.label ?? "Current Semester",
        canAccess: true,
        rawName: o.Name,
        ...(o.Code ? { rawCode: o.Code } : {}),
        ...(o.Type?.Id !== undefined ? { orgUnitTypeId: o.Type.Id } : {}),
        ...(a.IsActive !== undefined ? { isActive: a.IsActive } : {}),
        ...(a.StartDate ? { startDate: a.StartDate } : {}),
        ...(a.EndDate ? { endDate: a.EndDate } : {}),
        ...(PinDate ? { pinDate: PinDate } : {}),
      };
    },
  );

  return {
    enrollments,
    bookmark: page.PagingInfo.Bookmark || "",
    hasMore: page.PagingInfo.HasMoreItems,
  };
}

/** Parse D2L parent Semester org units (`/d2l/api/lp/{ver}/enrollments/myenrollments/?orgUnitTypeId=5`). */
export function parseBrightspaceSemesters(raw: unknown): SemesterOrgUnit[] {
  const parsed = MyEnrollmentsPageSchema.safeParse(raw);
  if (!parsed.success) return [];
  return parsed.data.Items.map(({ OrgUnit: o, Access: a }) => ({
    orgId: o.Id,
    name: o.Name,
    ...(o.Code ? { code: o.Code } : {}),
    ...(a.StartDate ? { startDate: a.StartDate } : {}),
    ...(a.EndDate ? { endDate: a.EndDate } : {}),
    ...(a.IsActive !== undefined ? { isActive: a.IsActive } : {}),
  }));
}

/** Select only the current-term academic courses from Brightspace enrollments. */
export function selectCurrentTermEnrollments(
  enrollments: ReadonlyArray<ParsedEnrollment>,
  options?: CurrentTermSelectionOptions,
): ParsedEnrollment[] {
  return selectCurrentTermCourses(enrollments, options);
}

export function enrollmentToCourse(
  e: ParsedEnrollment,
  index: number,
  universityId: UniversityId,
): Course {
  return {
    id: `course_bs_${e.orgId}` as CourseId,
    code: e.code,
    name: e.name,
    color: COURSE_COLORS[index % COURSE_COLORS.length] ?? "denim",
    term: e.term,
    universityId,
    brightspaceOrgId: e.orgId,
  };
}

export interface GradebookMeta {
  readonly system: "weighted" | "points" | "formula" | "unknown";
  readonly categories:
    | ReadonlyArray<{
        readonly weight: number | null;
        readonly excluded: boolean;
        readonly drops: number;
        readonly items: ReadonlyArray<{
          readonly id: string;
          readonly weight: number | null;
          readonly counts: boolean;
        }>;
      }>
    | null;
}

const finiteNum = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

export function parseBrightspaceGradebook(setup: unknown, categories: unknown): GradebookMeta {
  const rawSystem = (setup as { GradingSystem?: unknown } | null)?.GradingSystem;
  const system =
    rawSystem === "Weighted"
      ? "weighted"
      : rawSystem === "Points"
        ? "points"
        : rawSystem === "Formula"
          ? "formula"
          : "unknown";
  const parsedCats = z.array(z.record(z.string(), z.unknown())).max(500).safeParse(categories);
  return {
    system,
    categories: parsedCats.success
      ? parsedCats.data.map((c) => ({
          weight: finiteNum(c.Weight),
          excluded: c.ExcludeFromFinalGrade === true,
          drops:
            (finiteNum(c.NumberOfLowestToDrop) ?? 0) + (finiteNum(c.NumberOfHighestToDrop) ?? 0),
          items: (Array.isArray(c.Grades) ? (c.Grades as Record<string, unknown>[]) : [])
            .filter((g) => g && g.Id != null)
            .map((g) => ({
              id: String(g.Id),
              weight: finiteNum(g.Weight),
              counts: g.IsBonus !== true && g.ExcludeFromFinalGradeCalculation !== true,
            })),
        }))
      : null,
  };
}

/**
 * Only trust weights when Brightspace confirms a Weighted gradebook with fixed item shares <= 100%
 * (DESIGN.md rule 7: never guess weights from Points or Formula gradebooks).
 */
export function computeTrustedWeights(
  rows: ReadonlyArray<Record<string, unknown>>,
  book: GradebookMeta,
): Map<string, number> {
  const shares = new Map<string, number>();
  if (book.system !== "weighted") return shares;
  if (book.categories === null && rows.some((r) => r.GradeObjectType === 9)) return shares;

  const inCategory = new Map<string, number | null>();
  for (const c of book.categories ?? []) {
    const counted = c.items.filter((i) => i.counts && i.weight !== null);
    const sum = counted.reduce((n, i) => n + (i.weight ?? 0), 0);
    const scale =
      c.excluded || c.drops > 0 || c.weight === null || counted.length === 0
        ? null
        : Math.abs(sum - 100) < 0.5
          ? c.weight / 100
          : Math.abs(sum - c.weight) < 0.5
            ? 1
            : null;
    for (const i of c.items) {
      inCategory.set(i.id, scale !== null && i.counts && i.weight !== null ? i.weight * scale : null);
    }
  }

  let total = (book.categories ?? []).reduce((n, c) => n + (c.excluded ? 0 : c.weight ?? 0), 0);
  for (const r of rows) {
    if (r.GradeObjectType !== 1 || r.GradeObjectIdentifier == null) continue;
    const key = String(r.GradeObjectIdentifier);
    if (inCategory.has(key)) {
      const w = inCategory.get(key);
      if (w) shares.set(key, Math.round(w * 100) / 100);
      continue;
    }
    const w = finiteNum(r.WeightedDenominator);
    if (w !== null && w > 0 && w <= 100) {
      shares.set(key, Math.round(w * 100) / 100);
      total += w;
    }
  }
  return total > 100.5 ? new Map() : shares;
}

function unwrapList(raw: unknown): Record<string, unknown>[] {
  const list =
    raw && typeof raw === "object" && !Array.isArray(raw) && Array.isArray((raw as { Objects?: unknown }).Objects)
      ? (raw as { Objects: unknown[] }).Objects
      : raw;
  const parsed = z.array(z.record(z.string(), z.unknown())).max(2000).safeParse(list);
  return parsed.success ? parsed.data : [];
}

export function parseCourseBrightspacePayload(input: {
  readonly course: Course;
  readonly universityId: UniversityId;
  readonly timezone: string;
  readonly observedAt: string;
  readonly announcementsRaw?: unknown;
  readonly assignmentsRaw?: unknown;
  readonly quizzesRaw?: unknown;
  readonly gradesRaw?: unknown;
  readonly gradebook?: GradebookMeta;
}): { readonly assessments: Assessment[]; readonly sources: Source[] } {
  const origin = getUniversity(input.universityId).brightspaceOrigin;
  const orgId = input.course.brightspaceOrgId ?? input.course.id;
  const courseHome = `${origin}/d2l/home/${orgId}`;
  const observedMs = Date.parse(input.observedAt);
  const observedNow = Number.isFinite(observedMs) ? new Date(observedMs) : new Date();
  const assessments: Assessment[] = [];
  const sources: Source[] = [];

  // Announcements -> official sources
  for (const r of unwrapList(input.announcementsRaw)) {
    if (r.IsHidden === true || r.IsPublished === false || r.Id == null) continue;
    const rawTitle = typeof r.Title === "string" && r.Title.trim() ? r.Title.trim() : "Announcement";
    const body = extractRichText(r.Body);
    const quote = body.slice(0, 420) || rawTitle;
    const srcId = `src_bs_${orgId}_ann_${String(r.Id)}` as SourceId;
    sources.push({
      id: srcId,
      courseId: input.course.id,
      kind: "brightspace_announcement",
      title: rawTitle.slice(0, 300),
      quote,
      fullText: body,
      anchor: createQuoteAnchor(body, quote),
      location: `Brightspace · ${input.course.code} · Announcements`,
      url: courseHome,
      observedAt: input.observedAt,
      authority: "official",
      contentHash: sha256(JSON.stringify({ rawTitle, body })),
    });
  }

  // Assignments (Dropboxes)
  for (const r of unwrapList(input.assignmentsRaw)) {
    if (r.Id == null || typeof r.Name !== "string" || !r.Name.trim()) continue;
    const idStr = String(r.Id);
    const title = cleanAssessmentTitle(r.Name);
    const due = parseDueAt(r.DueDate, input.timezone);
    const availability =
      r.Availability && typeof r.Availability === "object"
        ? (r.Availability as { EndDate?: unknown; StartDate?: unknown })
        : null;
    const closesAt = parseDueAt(availability?.EndDate ?? r.EndDate, input.timezone);
    const isClosed =
      r.IsHidden === true ||
      (closesAt !== undefined && isDueAtInPast(closesAt, observedNow, input.timezone));
    const submittable =
      r.IsHidden === true
        ? false
        : closesAt !== undefined
          ? !isClosed
          : undefined;
    const body = extractRichText(r.CustomInstructions);
    const srcId = `src_bs_${orgId}_asmt_${idStr}` as SourceId;
    const fullText = `${r.Name}\n${due?.date ? `Due: ${due.date}\n` : ""}${body}`.trim();
    sources.push({
      id: srcId,
      courseId: input.course.id,
      kind: "brightspace_assignment",
      title: r.Name.slice(0, 300),
      quote: fullText.slice(0, 400),
      fullText,
      location: `Brightspace · ${input.course.code} · Assignments`,
      url: courseHome,
      observedAt: input.observedAt,
      authority: "official",
      contentHash: sha256(fullText),
    });
    const draft: Assessment = {
      id: `asmt_bs_${orgId}_drop_${idStr}` as AssessmentId,
      courseId: input.course.id,
      title,
      rawTitle: r.Name.slice(0, 300),
      kind: inferAssessmentKind(title),
      ...(due ? { due } : {}),
      ...(closesAt ? { closesAt } : {}),
      ...(submittable !== undefined ? { submittable } : {}),
      weight: null,
      score: null,
      state: "upcoming",
      sourceIds: [srcId],
      brightspaceKey: `${orgId}:assignment:${idStr}`,
    };
    const state = isAssessmentMissed(draft, observedNow, input.timezone) ? "missed" : "upcoming";
    assessments.push({
      ...draft,
      state,
      ...(state === "missed" && draft.submittable === undefined ? { submittable: false } : {}),
    });
  }

  // Quizzes
  for (const r of unwrapList(input.quizzesRaw)) {
    if (r.IsActive === false || r.QuizId == null || typeof r.Name !== "string" || !r.Name.trim()) {
      continue;
    }
    const idStr = String(r.QuizId);
    const title = cleanAssessmentTitle(r.Name);
    const availability =
      r.Availability && typeof r.Availability === "object"
        ? (r.Availability as { EndDate?: unknown; StartDate?: unknown })
        : null;
    const due = parseDueAt(r.DueDate ?? r.EndDate ?? availability?.EndDate, input.timezone);
    const closesAt = parseDueAt(r.EndDate ?? availability?.EndDate, input.timezone);
    const submittable =
      closesAt !== undefined ? !isDueAtInPast(closesAt, observedNow, input.timezone) : undefined;
    const body = extractRichText(r.Description);
    const srcId = `src_bs_${orgId}_quiz_${idStr}` as SourceId;
    const fullText = `${r.Name}\n${due?.date ? `Due: ${due.date}\n` : ""}${body}`.trim();
    sources.push({
      id: srcId,
      courseId: input.course.id,
      kind: "brightspace_quiz",
      title: r.Name.slice(0, 300),
      quote: fullText.slice(0, 400),
      fullText,
      location: `Brightspace · ${input.course.code} · Quizzes`,
      url: courseHome,
      observedAt: input.observedAt,
      authority: "official",
      contentHash: sha256(fullText),
    });
    const draft: Assessment = {
      id: `asmt_bs_${orgId}_quiz_${idStr}` as AssessmentId,
      courseId: input.course.id,
      title,
      rawTitle: r.Name.slice(0, 300),
      kind: inferAssessmentKind(title),
      ...(due ? { due } : {}),
      ...(closesAt ? { closesAt } : {}),
      ...(submittable !== undefined ? { submittable } : {}),
      weight: null,
      score: null,
      state: "upcoming",
      sourceIds: [srcId],
      brightspaceKey: `${orgId}:quiz:${idStr}`,
    };
    const state = isAssessmentMissed(draft, observedNow, input.timezone) ? "missed" : "upcoming";
    assessments.push({
      ...draft,
      state,
      ...(state === "missed" && draft.submittable === undefined ? { submittable: false } : {}),
    });
  }

  // Grades -> merge into matching assessments by normalized title or add as graded assessment
  const gradeRows = unwrapList(input.gradesRaw);
  const trustedWeights = computeTrustedWeights(
    gradeRows,
    input.gradebook ?? { system: "unknown", categories: null },
  );
  for (const r of gradeRows) {
    if (r.GradeObjectIdentifier == null || typeof r.GradeObjectName !== "string") continue;
    const idStr = String(r.GradeObjectIdentifier);
    const n = finiteNum(r.PointsNumerator);
    const d = finiteNum(r.PointsDenominator);
    const score =
      r.GradeObjectType === 1 && n !== null && d !== null && d > 0 && n >= 0 && n <= d * 1.5
        ? Math.round((n / d) * 10_000) / 100
        : null;
    const displayedGrade =
      typeof r.DisplayedGrade === "string" ? htmlToPlainText(r.DisplayedGrade).slice(0, 120) : "";
    const weight = trustedWeights.get(idStr) ?? null;
    const title = cleanAssessmentTitle(r.GradeObjectName);
    const srcId = `src_bs_${orgId}_grade_${idStr}` as SourceId;
    const fullText = `Grade: ${displayedGrade || "Not released"}${
      n !== null && d !== null ? ` (${n} / ${d})` : ""
    }${weight !== null ? `\nTrusted weight: ${weight}%` : ""}`;
    sources.push({
      id: srcId,
      courseId: input.course.id,
      kind: "brightspace_grade",
      title: r.GradeObjectName.slice(0, 300),
      quote: fullText,
      fullText,
      location: `Brightspace · ${input.course.code} · Grades`,
      url: courseHome,
      observedAt: input.observedAt,
      authority: "official",
      contentHash: sha256(fullText),
    });

    const match = assessments.find(
      (a) => a.title.toLowerCase() === title.toLowerCase(),
    );
    if (match) {
      if (score !== null) {
        (match as { score: number | null }).score = score;
        (match as { state: Assessment["state"] }).state = "graded";
      }
      if (displayedGrade) (match as { displayedGrade?: string }).displayedGrade = displayedGrade;
      if (weight !== null) (match as { weight: number | null }).weight = weight;
      match.sourceIds.push(srcId);
    } else {
      assessments.push({
        id: `asmt_bs_${orgId}_grade_${idStr}` as AssessmentId,
        courseId: input.course.id,
        title,
        rawTitle: r.GradeObjectName.slice(0, 300),
        kind: inferAssessmentKind(title),
        weight,
        score,
        ...(displayedGrade ? { displayedGrade } : {}),
        state: score !== null ? "graded" : "upcoming",
        sourceIds: [srcId],
        brightspaceKey: `${orgId}:grade:${idStr}`,
      });
    }
  }

  return { assessments, sources };
}
