import { z } from "zod";
import { IanaTimezoneSchema, UniversityIdSchema } from "./domain.js";
import { NotificationPrefsSchema } from "./notifications.js";

/** Named palettes, each with a light and a dark variant (like t3code's themes). */
export const ThemeIdSchema = z.enum(["hayzen", "paper", "grove", "ocean", "ember", "iris", "rose"]);
export type ThemeId = z.infer<typeof ThemeIdSchema>;

export const AppSettingsSchema = z.object({
  calmMode: z.boolean().default(false),
  /** Light/dark appearance. Legacy "paper" reads as light. */
  theme: z.enum(["dark", "light", "system", "paper"]).default("dark"),
  themeId: ThemeIdSchema.default("hayzen"),
  contrast: z.enum(["standard", "more"]).default("standard"),
  textSize: z.enum(["small", "default", "large"]).default("default"),
  clock: z.enum(["12h", "24h"]).default("12h"),
  /** Master switch for desktop notifications (deadlines, exams, classes, grades) while Hayzen is open. */
  reminders: z.boolean().default(false),
  notifications: NotificationPrefsSchema.prefault({}),
  timezone: IanaTimezoneSchema.default("America/Toronto"),
  universityId: UniversityIdSchema.default("carleton"),
  mcpEnabled: z.boolean().default(false),
  /** Set when the student finishes or skips first-run setup; null means setup has not been seen. */
  onboardingCompletedAt: z.string().datetime({ offset: true }).nullable().default(null),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const AppSettingsPatchSchema = AppSettingsSchema.partial();
export type AppSettingsPatch = z.infer<typeof AppSettingsPatchSchema>;

export const McpStatusSchema = z.object({
  enabled: z.boolean(),
  endpointUrl: z.string().optional(),
  /** True only when user explicitly opts in and reveals/copies local config. */
  hasToken: z.boolean(),
  toolCount: z.number().int().min(0),
});
export type McpStatus = z.infer<typeof McpStatusSchema>;
