import { z } from "zod";
import { AssessmentIdSchema, CourseIdSchema, ExamIdSchema } from "./domain.js";

// ── Branded IDs ──────────────────────────────────────────────────────────────

export const MaterialIdSchema = z.string().min(1).brand<"MaterialId">();
export type MaterialId = z.infer<typeof MaterialIdSchema>;

export const AnnotationIdSchema = z.string().min(1).brand<"AnnotationId">();
export type AnnotationId = z.infer<typeof AnnotationIdSchema>;

export const FlashcardIdSchema = z.string().min(1).brand<"FlashcardId">();
export type FlashcardId = z.infer<typeof FlashcardIdSchema>;

// ── Course Materials ─────────────────────────────────────────────────────────

export const MaterialSourceKindSchema = z.enum([
  "brightspace_content",
  "local_import",
  "lecture_note",
  "audio",
]);
export type MaterialSourceKind = z.infer<typeof MaterialSourceKindSchema>;

export const MaterialDownloadStateSchema = z.enum([
  "metadata",
  "downloading",
  "cached",
  "indexed",
  "error",
]);
export type MaterialDownloadState = z.infer<typeof MaterialDownloadStateSchema>;

export const CourseMaterialSchema = z.object({
  id: MaterialIdSchema,
  courseId: CourseIdSchema.optional(),
  sourceKind: MaterialSourceKindSchema,
  /** Breadcrumb path from LMS module tree, e.g. "Week 4 / Lecture Slides". */
  modulePath: z.string().default(""),
  title: z.string().min(1).max(300),
  fileName: z.string().min(1).max(300),
  mimeType: z.string().min(1).max(160),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  byteSize: z.number().int().min(0).default(0),
  pageCount: z.number().int().min(0).default(0),
  downloadState: MaterialDownloadStateSchema,
  remoteOrgUnitId: z.string().optional(),
  remoteTopicId: z.string().optional(),
  remoteUrl: z.string().optional(),
  error: z.string().optional(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
});
export type CourseMaterial = z.infer<typeof CourseMaterialSchema>;

export const MaterialPageSchema = z.object({
  materialId: MaterialIdSchema,
  pageNumber: z.number().int().min(1),
  heading: z.string().optional(),
  textContent: z.string(),
});
export type MaterialPage = z.infer<typeof MaterialPageSchema>;

export const MaterialSearchHitSchema = z.object({
  materialId: MaterialIdSchema,
  courseId: CourseIdSchema.optional(),
  title: z.string(),
  pageNumber: z.number().int().min(1),
  heading: z.string().optional(),
  snippet: z.string(),
  score: z.number(),
});
export type MaterialSearchHit = z.infer<typeof MaterialSearchHitSchema>;

// ── Semantic Annotations & Live Ink Op-Log ───────────────────────────────────

export const AnnotationKindSchema = z.enum(["highlight", "note", "ink", "ai_note"]);
export type AnnotationKind = z.infer<typeof AnnotationKindSchema>;

export const AnnotationLayerSchema = z.enum(["student", "ai"]);
export type AnnotationLayer = z.infer<typeof AnnotationLayerSchema>;

export const AnnotationColorSchema = z.enum(["yellow", "red", "blue", "green", "purple"]);
export type AnnotationColor = z.infer<typeof AnnotationColorSchema>;

export const AnnotationTagSchema = z.enum(["key", "confused", "exam", "formula", "note"]);
export type AnnotationTag = z.infer<typeof AnnotationTagSchema>;

/** Normalized rectangle in [0..1] page coordinates so desktop PDF.js & iPad PDFKit align cleanly. */
export const NormalizedRectSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
});
export type NormalizedRect = z.infer<typeof NormalizedRectSchema>;

/** Normalized stroke polyline in [0..1] page coordinates for cross-platform ink rendering. */
export const InkStrokeSchema = z.object({
  color: z.string().min(1).max(32),
  width: z.number().positive().max(0.05),
  /** Flattened or paired [x, y, pressure?] points in [0..1] page coordinates. */
  points: z.array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)])).min(1),
});
export type InkStroke = z.infer<typeof InkStrokeSchema>;

export const MaterialAnnotationSchema = z.object({
  id: AnnotationIdSchema,
  materialId: MaterialIdSchema,
  courseId: CourseIdSchema.optional(),
  pageNumber: z.number().int().min(1),
  kind: AnnotationKindSchema,
  layer: AnnotationLayerSchema.default("student"),
  color: AnnotationColorSchema.default("yellow"),
  tag: AnnotationTagSchema.default("key"),
  quote: z.string().max(4000).optional(),
  comment: z.string().max(8000).optional(),
  ocrText: z.string().max(4000).optional(),
  rects: z.array(NormalizedRectSchema).default([]),
  strokes: z.array(InkStrokeSchema).default([]),
  audioOffsetMs: z.number().int().min(0).optional(),
  linkedAssessmentId: AssessmentIdSchema.optional(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
});
export type MaterialAnnotation = z.infer<typeof MaterialAnnotationSchema>;

export const AnnotationOpSchema = z.object({
  seq: z.number().int().min(1),
  opId: z.string().min(1),
  deviceId: z.string().min(1),
  materialId: MaterialIdSchema,
  annotationId: AnnotationIdSchema,
  opType: z.enum(["upsert", "delete"]),
  annotation: MaterialAnnotationSchema.optional(),
  createdAt: z.string().datetime({ offset: true }),
});
export type AnnotationOp = z.infer<typeof AnnotationOpSchema>;

// ── FSRS Flashcards ──────────────────────────────────────────────────────────

export const FlashcardStateSchema = z.enum(["new", "learning", "review", "relearning"]);
export type FlashcardState = z.infer<typeof FlashcardStateSchema>;

export const FsrsRatingSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
export type FsrsRating = z.infer<typeof FsrsRatingSchema>;

export const FlashcardSchema = z.object({
  id: FlashcardIdSchema,
  courseId: CourseIdSchema.optional(),
  materialId: MaterialIdSchema.optional(),
  pageNumber: z.number().int().min(1).optional(),
  annotationId: AnnotationIdSchema.optional(),
  front: z.string().min(1).max(2000),
  back: z.string().min(1).max(4000),
  tags: z.array(z.string().max(60)).default([]),
  state: FlashcardStateSchema.default("new"),
  dueAt: z.string().datetime({ offset: true }),
  stability: z.number().min(0).default(0),
  difficulty: z.number().min(1).max(10).default(5),
  reps: z.number().int().min(0).default(0),
  lapses: z.number().int().min(0).default(0),
  lastReviewedAt: z.string().datetime({ offset: true }).optional(),
  createdAt: z.string().datetime({ offset: true }),
});
export type Flashcard = z.infer<typeof FlashcardSchema>;

// ── Drag-and-Drop AI Composer Context Chips ──────────────────────────────────

export const ChatContextItemSchema = z.object({
  kind: z.enum(["material", "material_page", "annotation", "assessment", "course", "exam"]),
  id: z.string().min(1),
  label: z.string().min(1).max(200),
  courseId: CourseIdSchema.optional(),
  courseCode: z.string().max(40).optional(),
  materialId: MaterialIdSchema.optional(),
  pageNumber: z.number().int().min(1).optional(),
  annotationId: AnnotationIdSchema.optional(),
  assessmentId: AssessmentIdSchema.optional(),
  examId: ExamIdSchema.optional(),
  excerpt: z.string().max(1000).optional(),
});
export type ChatContextItem = z.infer<typeof ChatContextItemSchema>;
