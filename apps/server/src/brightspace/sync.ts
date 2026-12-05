import { z } from "zod";
import {
  HayzenRpcError,
  type Assessment,
  type Connection,
  type Course,
  type Source,
  type SyncProgressEvent,
  type UniversityId,
} from "@hayzen/contracts";
import { KeyedLock, mapWithConcurrency } from "@hayzen/core";
import type { BrightspaceBridge, ProposeChangeInput, SemesterStore } from "../interfaces.js";
import {
  enrollmentToCourse,
  parseBrightspaceEnrollments,
  parseBrightspaceGradebook,
  parseCourseBrightspacePayload,
} from "./parser.js";

class SsoReauthRequiredError extends Error {
  constructor() {
    super("Brightspace session expired — please sign in again.");
    this.name = "SsoReauthRequiredError";
  }
}

const ALLOWED_D2L_PATH = /^\/d2l\/api\/(?:versions\/|(?:lp|le)\/\d+\.\d+\/)/;
const REQUEST_LIMIT = 90;

export interface BrightspaceService {
  readonly status: () => Promise<Connection>;
  readonly connect: (universityId?: UniversityId) => Promise<Connection>;
  readonly syncNow: (
    universityId?: UniversityId,
    signal?: AbortSignal,
  ) => Promise<{ connection: Connection; coursesSynced: number; changesProposed: number }>;
  readonly disconnect: () => Promise<Connection>;
  readonly subscribeProgress: (listener: (event: SyncProgressEvent) => void) => () => void;
  readonly emitProgress: (event: SyncProgressEvent) => void;
}

export function createBrightspaceService(deps: {
  readonly store: SemesterStore;
  readonly bridge: BrightspaceBridge | null;
}): BrightspaceService {
  const lock = new KeyedLock();
  const progressListeners = new Set<(event: SyncProgressEvent) => void>();

  const emit = (event: SyncProgressEvent) => {
    for (const fn of progressListeners) {
      try {
        fn(event);
      } catch {
        // Ignore subscriber error
      }
    }
  };

  const resolveUniversity = async (requested?: UniversityId): Promise<UniversityId> => {
    if (requested) return requested;
    const settings = await deps.store.getSettings();
    return settings.universityId;
  };

  return {
    status: () => deps.store.getConnection(),

    subscribeProgress(listener) {
      progressListeners.add(listener);
      return () => {
        progressListeners.delete(listener);
      };
    },

    emitProgress: emit,

    async connect(requestedUniversity) {
      if (!deps.bridge) {
        throw new HayzenRpcError(
          "Unavailable",
          "Embedded Brightspace browser is available in the Hayzen Desktop app.",
        );
      }
      const universityId = await resolveUniversity(requestedUniversity);
      await deps.store.updateSettings({ universityId });

      const waiting: Connection = {
        provider: "brightspace",
        universityId,
        state: "waiting_for_signin",
        lastAttemptAt: new Date().toISOString(),
        courseCount: 0,
      };
      await deps.store.saveConnection(waiting);

      await deps.bridge.openSignInWindow(universityId);
      const signedIn = await deps.bridge.checkSession(universityId);

      const next: Connection = {
        provider: "brightspace",
        universityId,
        state: signedIn ? "connected" : "disconnected",
        lastAttemptAt: new Date().toISOString(),
        ...(signedIn ? { lastSuccessAt: new Date().toISOString() } : {}),
        courseCount: (await deps.store.getConnection()).courseCount,
      };
      return deps.store.saveConnection(next);
    },

    async syncNow(requestedUniversity, signal) {
      return lock.run("brightspace-sync", async () => {
        if (!deps.bridge) {
          throw new HayzenRpcError(
            "Unavailable",
            "Embedded Brightspace browser is available in the Hayzen Desktop app.",
          );
        }
        const universityId = await resolveUniversity(requestedUniversity);
        const settings = await deps.store.getSettings();
        const prevConn = await deps.store.getConnection();
        const attemptAt = new Date().toISOString();

        await deps.store.saveConnection({
          ...prevConn,
          universityId,
          state: "syncing",
          lastAttemptAt: attemptAt,
        });
        emit({ phase: "connecting", message: "Checking Brightspace session…", done: 0, total: 1 });

        let requestCount = 0;
        const getD2l = async (path: string, optional = false): Promise<unknown> => {
          if (signal?.aborted) throw new HayzenRpcError("Unavailable", "Sync cancelled.");
          if (!ALLOWED_D2L_PATH.test(path)) {
            throw new HayzenRpcError("Invalid", `Blocked non-D2L path: ${path}`);
          }
          if (++requestCount > REQUEST_LIMIT) {
            throw new HayzenRpcError("Unavailable", "Reached per-sync Brightspace request cap.");
          }
          // Polite pacing so campus Brightspace never rate-limits the student
          await new Promise((r) => setTimeout(r, 250));
          const res = await deps.bridge!.fetchJson(universityId, path, signal);
          if (res.redirectedToSso || res.status === 401 || (res.status === 200 && !res.isJson)) {
            throw new SsoReauthRequiredError();
          }
          if (optional && (res.status === 403 || res.status === 404)) {
            return null;
          }
          if (res.status !== 200) {
            throw new HayzenRpcError(
              "Unavailable",
              `Brightspace returned HTTP ${res.status} on ${path}. Previous data is preserved.`,
            );
          }
          return res.data;
        };

        try {
          await deps.bridge.beginSync?.(universityId);
          const versionsRaw = await getD2l("/d2l/api/versions/");
          const versions = z
            .array(
              z.object({
                ProductCode: z.string(),
                LatestVersion: z.string().regex(/^\d+\.\d+$/),
              }),
            )
            .parse(versionsRaw);
          const lp = versions.find((v) => v.ProductCode === "lp")?.LatestVersion;
          const le = versions.find((v) => v.ProductCode === "le")?.LatestVersion;
          if (!lp || !le) {
            throw new HayzenRpcError("Unavailable", "Brightspace API versions unavailable.");
          }

          emit({ phase: "discovering", message: "Discovering enrolled courses…", done: 0, total: 1 });
          const allEnrollments = [];
          let bookmark = "";
          const seenBookmarks = new Set<string>();
          for (let page = 0; page < 8; page++) {
            const raw = await getD2l(
              `/d2l/api/lp/${lp}/enrollments/myenrollments/?orgUnitTypeId=3${
                bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ""
              }`,
            );
            const parsed = parseBrightspaceEnrollments(raw);
            allEnrollments.push(...parsed.enrollments);
            if (!parsed.hasMore || !parsed.bookmark || seenBookmarks.has(parsed.bookmark)) break;
            seenBookmarks.add(parsed.bookmark);
            bookmark = parsed.bookmark;
          }

          // Deduplicate and sort newest-first (by StartDate/EndDate, then OrgUnit ID desc)
          // so past semesters never crowd out the student's current courses.
          const uniqueEnrollments = [...new Map(allEnrollments.map((e) => [e.orgId, e])).values()];
          const dateMs = (iso?: string) => {
            if (!iso) return 0;
            const ms = Date.parse(iso);
            return Number.isFinite(ms) ? ms : 0;
          };
          uniqueEnrollments.sort((a, b) => {
            const byStart = dateMs(b.startDate) - dateMs(a.startDate);
            if (byStart !== 0) return byStart;
            const byEnd = dateMs(b.endDate) - dateMs(a.endDate);
            if (byEnd !== 0) return byEnd;
            return Number(b.orgId) - Number(a.orgId);
          });

          // Keep the newest/accessible courses (cap at 12 per sync for speed & low RAM)
          const courses: Course[] = uniqueEnrollments
            .slice(0, 12)
            .map((e, idx) => enrollmentToCourse(e, idx, universityId));

          const existingSemester = await deps.store.getSemester();
          const existingById = new Map(existingSemester.assessments.map((a) => [a.id, a]));
          const allAssessments: Assessment[] = [];
          const allSources: Source[] = [];
          const proposedChanges: ProposeChangeInput[] = [];
          const observedAt = new Date().toISOString();

          for (let i = 0; i < courses.length; i++) {
            const course = courses[i]!;
            const orgId = course.brightspaceOrgId!;
            emit({
              phase: "fetching",
              message: `Reading ${course.code}…`,
              done: i,
              total: courses.length,
            });

            const coursePaths = [
              `/d2l/api/le/${le}/${orgId}/news/`,
              `/d2l/api/le/${le}/${orgId}/dropbox/folders/`,
              `/d2l/api/le/${le}/${orgId}/quizzes/`,
              `/d2l/api/le/${le}/${orgId}/grades/values/myGradeValues/`,
              `/d2l/api/le/${le}/${orgId}/grades/setup/`,
              `/d2l/api/le/${le}/${orgId}/grades/categories/`,
            ] as const;
            const [announcementsRaw, assignmentsRaw, quizzesRaw, gradesRaw, gradeSetup, gradeCats] =
              await mapWithConcurrency(coursePaths, 2, (path) => getD2l(path, true));

            const gradebook = parseBrightspaceGradebook(gradeSetup, gradeCats);
            const parsed = parseCourseBrightspacePayload({
              course,
              universityId,
              timezone: settings.timezone,
              observedAt,
              announcementsRaw,
              assignmentsRaw,
              quizzesRaw,
              gradesRaw,
              gradebook,
            });

            allSources.push(...parsed.sources);

            // Reconcile against existing assessments: propose Inbox changes instead of silently overwriting dates/weights
            for (const fresh of parsed.assessments) {
              const prev = existingById.get(fresh.id);
              if (prev) {
                const prevDueDate = prev.due?.date ?? prev.due?.instant ?? "";
                const freshDueDate = fresh.due?.date ?? fresh.due?.instant ?? "";
                if (prevDueDate && freshDueDate && prevDueDate !== freshDueDate) {
                  proposedChanges.push({
                    courseId: course.id,
                    entityType: "assessment",
                    entityId: prev.id,
                    entityTitle: prev.title,
                    field: "due",
                    oldValue: prev.due,
                    newValue: fresh.due,
                    oldDisplay: prevDueDate,
                    newDisplay: freshDueDate,
                    reason: `Brightspace updated the due date for ${prev.title}.`,
                    proposedBy: "brightspace_sync",
                    sourceIds: fresh.sourceIds,
                  });
                  // Keep previous due date until the student approves in Inbox!
                  allAssessments.push({
                    ...fresh,
                    ...(prev.due ? { due: prev.due } : {}),
                  });
                  continue;
                }
              }
              allAssessments.push(fresh);
            }
          }

          emit({
            phase: "reconciling",
            message: "Saving organized semester…",
            done: courses.length,
            total: courses.length,
          });

          const saved = await deps.store.applyBrightspaceSync({
            universityId,
            courses,
            assessments: allAssessments,
            sources: allSources,
            proposedChanges,
            syncedAt: observedAt,
          });

          const connection = await deps.store.getConnection();
          emit({
            phase: "done",
            message: `Synced ${saved.coursesSynced} courses (${saved.changesProposed} new changes).`,
            done: courses.length,
            total: courses.length,
          });
          return {
            connection,
            coursesSynced: saved.coursesSynced,
            changesProposed: saved.changesProposed,
          };
        } catch (err) {
          if (err instanceof SsoReauthRequiredError) {
            const reauthConn: Connection = {
              ...prevConn,
              universityId,
              state: "needs_reauth",
              lastAttemptAt: attemptAt,
              error: err.message,
            };
            await deps.store.saveConnection(reauthConn);
            emit({ phase: "needs_reauth", message: err.message, done: 0, total: 1 });
            throw new HayzenRpcError("Unauthorized", err.message);
          }
          const msg = err instanceof Error ? err.message : "Brightspace sync failed.";
          await deps.store.saveConnection({
            ...prevConn,
            universityId,
            state: "error",
            lastAttemptAt: attemptAt,
            error: msg,
          });
          emit({ phase: "error", message: msg, done: 0, total: 1 });
          throw err;
        } finally {
          await deps.bridge.endSync?.().catch(() => undefined);
        }
      });
    },

    async disconnect() {
      const prev = await deps.store.getConnection();
      if (deps.bridge) {
        await deps.bridge.clearSession(prev.universityId);
      }
      return deps.store.saveConnection({
        provider: "brightspace",
        universityId: prev.universityId,
        state: "disconnected",
        courseCount: 0,
      });
    },
  };
}
