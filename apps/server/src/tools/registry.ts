import { z } from "zod";
import {
  AssessmentIdSchema,
  CourseIdSchema,
  DueAtSchema,
  SourceIdSchema,
  type SourceId,
} from "@hayzen/contracts";
import {
  evaluateCourseGrades,
  formatDueLabel,
  selectToday,
  universityLetterGrade,
} from "@hayzen/core";
import type { SemesterStore } from "../interfaces.js";

export interface ToolExecutionResult {
  readonly data: unknown;
  readonly sourceIds: ReadonlyArray<SourceId>;
  readonly summary: string;
  readonly proposedChangeId?: string;
}

export interface HayzenToolDef<Schema extends z.ZodObject<z.ZodRawShape> = z.ZodObject<z.ZodRawShape>> {
  readonly name: string;
  readonly description: string;
  readonly readOnly: boolean;
  readonly inputSchema: Schema;
  readonly execute: (input: z.infer<Schema>, store: SemesterStore) => Promise<ToolExecutionResult>;
}

function defineTool<Schema extends z.ZodObject<z.ZodRawShape>>(
  def: HayzenToolDef<Schema>,
): HayzenToolDef<Schema> {
  return def;
}

/**
 * Single shared tool registry consumed by BOTH Ask Hayzen (AI chat loop) and the local MCP server.
 * All academic query tools are strictly read-only. Suggested edits go through `propose_change`,
 * creating a pending Inbox Change for explicit student approval.
 */
export const HAYZEN_TOOLS = [
  defineTool({
    name: "get_today",
    description:
      "Get today's classes, next class, urgent/due-soon assessments, pending Inbox changes, and open tasks.",
    readOnly: true,
    inputSchema: z.object({}),
    async execute(_input, store) {
      const semester = await store.getSemester();
      const settings = await store.getSettings();
      const now = new Date();
      const today = selectToday(semester, now, settings.timezone);
      const sourceIds = new Set<SourceId>();
      for (const item of today.urgentAssessments) {
        for (const sid of item.assessment.sourceIds) sourceIds.add(sid);
      }
      for (const chg of today.pendingChanges) {
        for (const sid of chg.sourceIds) sourceIds.add(sid);
      }
      return {
        data: {
          origin: semester.origin,
          localDate: today.localDate,
          weekday: today.weekday,
          nextClass: today.nextClass,
          todayMeetings: today.todayMeetings,
          urgentAssessments: today.urgentAssessments.map((u) => ({
            id: u.assessment.id,
            courseCode: u.course?.code,
            title: u.assessment.title,
            kind: u.assessment.kind,
            dueLabel: formatDueLabel(u.assessment.due, now, settings.timezone),
            weight: u.assessment.weight,
            urgency: u.urgency,
            sourceIds: u.assessment.sourceIds,
          })),
          pendingChanges: today.pendingChanges.map((c) => ({
            id: c.id,
            entityTitle: c.entityTitle,
            oldDisplay: c.oldDisplay,
            newDisplay: c.newDisplay,
            reason: c.reason,
            sourceIds: c.sourceIds,
          })),
          openTasksCount: today.openTasks.length,
        },
        sourceIds: [...sourceIds],
        summary: `${today.urgentAssessments.length} urgent items, ${today.pendingChanges.length} pending changes`,
      };
    },
  }),

  defineTool({
    name: "search_semester",
    description:
      "Search across courses, assessments, tasks, pending changes, and archived Brightspace/syllabus sources by keyword.",
    readOnly: true,
    inputSchema: z.object({
      query: z.string().min(1).max(200).describe("Keyword, course code, assessment name, or topic"),
    }),
    async execute({ query }, store) {
      const semester = await store.getSemester();
      const q = query.toLowerCase().trim();
      const terms = q.split(/\s+/).filter(Boolean);
      const matches = (hay: string) => {
        const lower = hay.toLowerCase();
        return terms.every((t) => lower.includes(t));
      };

      const courses = semester.courses.filter((c) => matches(`${c.code} ${c.name} ${c.instructor ?? ""}`));
      const courseMap = new Map(semester.courses.map((c) => [c.id, c]));
      const assessments = semester.assessments
        .filter((a) => {
          const c = courseMap.get(a.courseId);
          return matches(`${c?.code ?? ""} ${c?.name ?? ""} ${a.title} ${a.kind} ${a.notes ?? ""}`);
        })
        .slice(0, 15);
      const sources = semester.sources
        .filter((s) => {
          const c = s.courseId ? courseMap.get(s.courseId) : undefined;
          return matches(`${c?.code ?? ""} ${s.title} ${s.quote} ${s.fullText ?? ""}`);
        })
        .slice(0, 10);

      const sourceIds = new Set<SourceId>();
      for (const a of assessments) a.sourceIds.forEach((id) => sourceIds.add(id));
      for (const s of sources) sourceIds.add(s.id);

      return {
        data: {
          courses: courses.map((c) => ({ id: c.id, code: c.code, name: c.name, instructor: c.instructor })),
          assessments: assessments.map((a) => ({
            id: a.id,
            courseCode: courseMap.get(a.courseId)?.code,
            title: a.title,
            kind: a.kind,
            due: a.due,
            weight: a.weight,
            score: a.score,
            state: a.state,
            sourceIds: a.sourceIds,
          })),
          sources: sources.map((s) => ({
            id: s.id,
            title: s.title,
            kind: s.kind,
            quote: s.quote,
            location: s.location,
            authority: s.authority,
          })),
        },
        sourceIds: [...sourceIds],
        summary: `Found ${courses.length} courses, ${assessments.length} assessments, ${sources.length} sources`,
      };
    },
  }),

  defineTool({
    name: "get_course",
    description:
      "Get full details for a course (by courseId or course code like 'COMP 3005'), including assessments, deterministic grade standing, meetings, and linked sources.",
    readOnly: true,
    inputSchema: z.object({
      courseId: CourseIdSchema.optional(),
      courseCode: z.string().min(2).max(40).optional(),
    }),
    async execute({ courseId, courseCode }, store) {
      const semester = await store.getSemester();
      const course = courseId
        ? semester.courses.find((c) => c.id === courseId)
        : courseCode
          ? semester.courses.find(
              (c) =>
                c.code.replace(/\s+/g, "").toLowerCase() ===
                courseCode.replace(/\s+/g, "").toLowerCase(),
            )
          : undefined;
      if (!course) {
        return { data: { error: "Course not found" }, sourceIds: [], summary: "Course not found" };
      }
      const assessments = semester.assessments.filter((a) => a.courseId === course.id);
      const meetings = semester.meetings.filter((m) => m.courseId === course.id);
      const sources = semester.sources.filter((s) => s.courseId === course.id);
      const grades = evaluateCourseGrades(course, assessments, 85);

      return {
        data: {
          course,
          meetings,
          assessments,
          gradeSummary: {
            ...grades.summary,
            currentLetter: universityLetterGrade(grades.summary.currentPercent, course.universityId),
            notes: grades.notes,
          },
          sources: sources.map((s) => ({
            id: s.id,
            title: s.title,
            kind: s.kind,
            quote: s.quote,
            location: s.location,
            authority: s.authority,
          })),
        },
        sourceIds: sources.map((s) => s.id),
        summary: `${course.code} (${assessments.length} assessments, ${sources.length} sources)`,
      };
    },
  }),

  defineTool({
    name: "get_assessment",
    description: "Get full details and evidence sources for a specific assessment.",
    readOnly: true,
    inputSchema: z.object({
      assessmentId: AssessmentIdSchema,
    }),
    async execute({ assessmentId }, store) {
      const semester = await store.getSemester();
      const assessment = semester.assessments.find((a) => a.id === assessmentId);
      if (!assessment) {
        return {
          data: { error: "Assessment not found" },
          sourceIds: [],
          summary: "Assessment not found",
        };
      }
      const course = semester.courses.find((c) => c.id === assessment.courseId);
      const sources = semester.sources.filter((s) => assessment.sourceIds.includes(s.id));
      return {
        data: {
          course: course ? { id: course.id, code: course.code, name: course.name } : null,
          assessment,
          sources,
        },
        sourceIds: sources.map((s) => s.id),
        summary: `${assessment.title} (${sources.length} sources)`,
      };
    },
  }),

  defineTool({
    name: "get_source",
    description: "Read the exact archived text, quote, location, and authority of a source by ID.",
    readOnly: true,
    inputSchema: z.object({
      sourceId: SourceIdSchema,
    }),
    async execute({ sourceId }, store) {
      const source = await store.getSource(sourceId);
      if (!source) {
        return { data: { error: "Source not found" }, sourceIds: [], summary: "Source not found" };
      }
      return {
        data: source,
        sourceIds: [source.id],
        summary: source.title,
      };
    },
  }),

  defineTool({
    name: "simulate_grade",
    description:
      "Run Hayzen's deterministic grade calculator for a course. Always use this tool instead of doing grade arithmetic yourself.",
    readOnly: true,
    inputSchema: z.object({
      courseId: CourseIdSchema,
      targetPercent: z.number().min(0).max(100).default(85),
      scenarioScores: z
        .record(z.string(), z.number().min(0).max(100))
        .optional()
        .describe("Optional map of assessmentId -> hypothetical score %"),
    }),
    async execute({ courseId, targetPercent, scenarioScores }, store) {
      const semester = await store.getSemester();
      const course = semester.courses.find((c) => c.id === courseId);
      if (!course) {
        return { data: { error: "Course not found" }, sourceIds: [], summary: "Course not found" };
      }
      const assessments = semester.assessments.filter((a) => a.courseId === course.id);
      const result = evaluateCourseGrades(course, assessments, targetPercent, scenarioScores ?? {});
      const sourceIds = semester.sources
        .filter((s) => s.courseId === course.id && s.kind === "syllabus")
        .map((s) => s.id);
      return {
        data: {
          courseCode: course.code,
          universityId: course.universityId,
          targetPercent,
          targetLetter: universityLetterGrade(targetPercent, course.universityId),
          summary: result.summary,
          simulation: result.simulation,
          examBlocked: result.examBlocked,
          notes: result.notes,
        },
        sourceIds,
        summary: `Simulated ${course.code} for target ${targetPercent}%`,
      };
    },
  }),

  defineTool({
    name: "propose_change",
    description:
      "Propose an update to an assessment (due date, weight, score, or notes) for the student to approve in their Inbox. Never mutates directly.",
    readOnly: false,
    inputSchema: z.object({
      assessmentId: AssessmentIdSchema,
      field: z.enum(["due", "weight", "score", "notes"]),
      newDue: DueAtSchema.optional(),
      newNumber: z.number().min(0).max(150).optional(),
      newNotes: z.string().max(4000).optional(),
      newDisplay: z.string().min(1).max(300),
      reason: z.string().min(1).max(1000),
      sourceIds: z.array(SourceIdSchema).default([]),
    }),
    async execute(input, store) {
      const semester = await store.getSemester();
      const assessment = semester.assessments.find((a) => a.id === input.assessmentId);
      if (!assessment) {
        return {
          data: { error: "Assessment not found" },
          sourceIds: [],
          summary: "Assessment not found",
        };
      }
      const oldValue = assessment[input.field];
      const newValue =
        input.field === "due"
          ? input.newDue
          : input.field === "notes"
            ? input.newNotes
            : input.newNumber;
      const oldDisplay =
        oldValue === null || oldValue === undefined
          ? "Not set"
          : typeof oldValue === "number"
            ? `${oldValue}%`
            : typeof oldValue === "string"
              ? oldValue
              : (oldValue.date ?? oldValue.instant ?? "Not set");

      const change = await store.proposeChange({
        courseId: assessment.courseId,
        entityType: "assessment",
        entityId: assessment.id,
        entityTitle: assessment.title,
        field: input.field,
        oldValue,
        newValue,
        oldDisplay,
        newDisplay: input.newDisplay,
        reason: input.reason,
        proposedBy: "ai_assistant",
        sourceIds: input.sourceIds,
      });

      return {
        data: { changeId: change.id, status: change.status, summary: `${assessment.title}: ${oldDisplay} -> ${input.newDisplay}` },
        sourceIds: input.sourceIds,
        summary: `Proposed ${input.field} change for ${assessment.title} (pending Inbox approval)`,
        proposedChangeId: change.id,
      };
    },
  }),
] as const;

export function getMcpToolDescriptors() {
  return HAYZEN_TOOLS.filter((t) => t.readOnly).map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: z.toJSONSchema(t.inputSchema),
  }));
}
