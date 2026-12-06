import { z } from "zod";
import { IanaTimezoneSchema, UniversityIdSchema } from "./domain.js";

export const AppSettingsSchema = z.object({
  calmMode: z.boolean().default(false),
  theme: z.enum(["dark", "light", "system", "paper"]).default("dark"),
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
