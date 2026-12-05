import type {
  ClassMeeting,
  Connection,
  CourseId,
  ExamEvent,
  Source,
  SourceId,
  StudentHold,
  StudentProfile,
  SyncProgressEvent,
  TranscriptCourse,
  UniversityId,
} from "@hayzen/contracts";
import {
  computeCgpaSummary,
  getUniversity,
  isBannerSessionExpired,
  parseBannerDetailSchedule,
  parseBannerFinalGrades,
  parseBannerHolds,
  parseBannerRegStatus,
  parseBannerTermOptions,
  parseCarletonExamSchedule,
  parseUAchieveAuditHtml,
  parseUAchieveLatestAuditLink,
} from "@hayzen/core";
import type { BrightspaceService } from "../brightspace/sync.js";
import type { BrightspaceBridge, SemesterStore } from "../interfaces.js";

export interface UniversitySyncResult {
  readonly connections: Connection[];
  readonly coursesSynced: number;
  readonly meetingsSynced: number;
  readonly examsSynced: number;
  readonly transcriptCoursesSynced: number;
  readonly changesProposed: number;
}

const normCode = (s: string): string => s.replace(/[^A-Za-z0-9]/g, "").toUpperCase();

/**
 * Single-SSO multi-platform orchestrator:
 * 1. Brightspace D2L (courses, live grades, assignments, quizzes, announcements)
 * 2. Ellucian Banner SSB (weekly class meetings with buildings/rooms/CRNs, official exam schedule
 *    with seat rows, official final grades & CGPA, program/standing, registration holds)
 * 3. CollegeSource uAchieve (degree audit requirements & graduation progress)
 *
 * All Banner requests run strictly sequentially so Banner's rotating SESSID stays valid,
 * and `p_idm_logout` is NEVER followed so the shared university SSO cookie survives.
 */
export async function syncUniversityAll(deps: {
  readonly store: SemesterStore;
  readonly bridge: BrightspaceBridge | null;
  readonly brightspace: BrightspaceService;
  readonly universityId?: UniversityId | undefined;
  readonly onProgress?: ((event: SyncProgressEvent) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<UniversitySyncResult> {
  const settings = await deps.store.getSettings();
  const universityId = deps.universityId ?? settings.universityId;
  const uni = getUniversity(universityId);
  const emit = deps.onProgress ?? (() => undefined);

  // Phase 1: Brightspace LMS sync
  let coursesSynced = 0;
  let changesProposed = 0;
  try {
    const bs = await deps.brightspace.syncNow(universityId, deps.signal);
    coursesSynced = bs.coursesSynced;
    changesProposed = bs.changesProposed;
  } catch (err) {
    // If Brightspace needs reauth, rethrow immediately since SSO session is missing.
    if (err instanceof Error && /sign in/i.test(err.message)) throw err;
  }

  let meetingsSynced = 0;
  let examsSynced = 0;
  let transcriptCoursesSynced = 0;

  if (!deps.bridge?.fetchPortalPage) {
    const sem = await deps.store.getSemester();
    return {
      connections: sem.connections,
      coursesSynced,
      meetingsSynced,
      examsSynced,
      transcriptCoursesSynced,
      changesProposed,
    };
  }

  const syncedAt = new Date().toISOString();
  const semester = await deps.store.getSemester();
  const courseIdByCode = new Map<string, CourseId>();
  for (const c of semester.courses) {
    courseIdByCode.set(normCode(c.code), c.id);
  }
  const lookupCourseId = (code: string): CourseId | undefined => courseIdByCode.get(normCode(code));

  try {
    // Phase 2: Ellucian Banner SSB (Timetable, Exams, Official Grades, Registration Status, Holds)
    if (uni.sis) {
      const sis = uni.sis;
      const base = sis.basePath.replace(/\/$/, "");
      const portal = (
        proc: string,
        opts?: { method?: "GET" | "POST"; body?: string; clearOrigin?: boolean },
      ) =>
        deps.bridge!.fetchPortalPage!(
          universityId,
          {
            entryUrl: sis.ssoEntryUrl,
            expectedOrigin: sis.origin,
            path: `${base}/${proc.replace(/^\//, "")}`,
            method: opts?.method ?? "GET",
            body: opts?.body,
            clearOriginCookiesBeforeEntry: opts?.clearOrigin,
          },
          deps.signal,
        );

      emit({
        phase: "fetching",
        message: `Connecting to ${uni.portalName} via shared SSO…`,
        done: 0,
        total: 5,
      });

      const schedProc = sis.detailScheduleProc ?? "bwskfshd.P_CrseSchdDetl";
      const termPage = await portal(schedProc, { clearOrigin: true });
      if (termPage.redirectedToSso || isBannerSessionExpired(termPage.html)) {
        await deps.store.saveConnection({
          provider: "banner_sis",
          universityId,
          state: "needs_reauth",
          lastAttemptAt: syncedAt,
          error: `Could not auto-authenticate ${uni.portalName}. Sign in again to refresh SSO.`,
          courseCount: 0,
        });
      } else {
        const sources: Source[] = [];
        const termOptions = parseBannerTermOptions(termPage.html);
        // Pick current/active term: prefer non-"View only" term closest to current date (or latest non-future)
        const nowYear = new Date().getFullYear();
        const activeTerm =
          termOptions.find((t) => !/view only/i.test(t.label) && t.label.includes(String(nowYear))) ??
          termOptions.find((t) => !/view only/i.test(t.label)) ??
          termOptions[0];

        let meetings: ClassMeeting[] = [];
        let termLabel: string | undefined = activeTerm?.label;
        if (activeTerm) {
          emit({
            phase: "fetching",
            message: `Syncing ${uni.portalName} timetable (${activeTerm.label})…`,
            done: 1,
            total: 5,
          });
          const schedRes = await portal(schedProc, {
            method: "POST",
            body: new URLSearchParams({ term_in: activeTerm.code }).toString(),
          });
          if (!schedRes.redirectedToSso && !isBannerSessionExpired(schedRes.html)) {
            const parsedCourses = parseBannerDetailSchedule(schedRes.html, (code) => {
              return (
                lookupCourseId(code) ??
                (`course_banner_${normCode(code).toLowerCase()}` as CourseId)
              );
            });
            meetings = parsedCourses.flatMap((c) => c.meetings);
            if (meetings.length > 0) {
              sources.push({
                id: `src_banner_sched_${activeTerm.code}` as SourceId,
                kind: "banner_schedule",
                title: `${uni.portalName} Detailed Timetable (${activeTerm.label})`,
                quote: parsedCourses
                  .map(
                    (c) =>
                      `${c.courseCode}-${c.section} (CRN ${c.crn}): ${c.meetings.map((m) => `${m.day} ${m.startTime}-${m.endTime} ${m.location ?? ""}`).join(", ")}`,
                  )
                  .join(" | ")
                  .slice(0, 3000),
                location: `${uni.portalName} · Student Detail Schedule`,
                url: `${sis.origin}${base}/${schedProc}`,
                observedAt: syncedAt,
                authority: "official",
              });
            }
          }
        }

        // Exam Schedule
        let exams: ExamEvent[] = [];
        if (sis.examListProc) {
          emit({
            phase: "fetching",
            message: `Syncing official exam schedule from ${uni.portalName}…`,
            done: 2,
            total: 5,
          });
          const examRes = await portal(sis.examListProc, { method: "POST", body: "" });
          if (!examRes.redirectedToSso && !isBannerSessionExpired(examRes.html)) {
            const examSourceId = `src_banner_exams_${activeTerm?.code ?? "cur"}` as SourceId;
            exams = parseCarletonExamSchedule(examRes.html, {
              sourceId: examSourceId,
              courseIdLookup: lookupCourseId,
            });
            if (exams.length > 0) {
              sources.push({
                id: examSourceId,
                kind: "banner_exam",
                title: `${uni.portalName} Official Exam Schedule`,
                quote: exams
                  .map(
                    (e) =>
                      `${e.courseCode} (${e.examType}): ${e.date} ${e.startTime}-${e.endTime} @ ${e.location ?? "TBA"}${e.rows ? ` rows ${e.rows}` : ""}`,
                  )
                  .join(" | ")
                  .slice(0, 3000),
                location: `${uni.portalName} · myExam Schedule`,
                url: `${sis.origin}${base}/${sis.examListProc}`,
                observedAt: syncedAt,
                authority: "official",
              });
            }
          }
        }

        // Official Final Grades (up to 6 recent completed terms for CGPA & transcript)
        let profileMerged: StudentProfile = { registrationWindows: [] };
        const transcript: TranscriptCourse[] = [];
        const gradesTermProc = sis.gradesTermProc ?? "bwskogrd.P_ViewTermGrde";
        const gradesViewProc = sis.gradesViewProc ?? "bwskogrd.P_ViewGrde";
        emit({
          phase: "fetching",
          message: `Syncing official grades & CGPA from ${uni.portalName}…`,
          done: 3,
          total: 5,
        });
        const gradesTermRes = await portal(gradesTermProc);
        if (!gradesTermRes.redirectedToSso && !isBannerSessionExpired(gradesTermRes.html)) {
          const gradeTerms = parseBannerTermOptions(gradesTermRes.html).slice(0, 6);
          for (const gt of gradeTerms) {
            const grRes = await portal(gradesViewProc, {
              method: "POST",
              body: new URLSearchParams({ term_in: gt.code }).toString(),
            });
            if (grRes.redirectedToSso || isBannerSessionExpired(grRes.html)) break;
            const parsed = parseBannerFinalGrades(grRes.html, gt.code, gt.label);
            profileMerged = { ...profileMerged, ...parsed.profile };
            transcript.push(...parsed.courses);
          }
          if (transcript.length > 0) {
            const cgpa = computeCgpaSummary(transcript, universityId);
            profileMerged = {
              ...profileMerged,
              ...(cgpa.cumulativeGpa !== null ? { cumulativeGpa: cgpa.cumulativeGpa } : {}),
              gpaScale: cgpa.gpaScale,
              totalEarnedCredits: cgpa.totalEarnedCredits,
            };
            sources.push({
              id: `src_banner_grades` as SourceId,
              kind: "banner_grades",
              title: `${uni.portalName} Official Final Grades`,
              quote: `Cumulative GPA: ${cgpa.cumulativeGpa ?? "N/A"}/${cgpa.gpaScale} · Earned credits: ${cgpa.totalEarnedCredits} across ${transcript.length} graded courses.`,
              location: `${uni.portalName} · Display Grades`,
              url: `${sis.origin}${base}/${gradesTermProc}`,
              observedAt: syncedAt,
              authority: "official",
            });
          }
        }

        // Registration status + holds
        emit({
          phase: "fetching",
          message: `Checking academic standing & holds on ${uni.portalName}…`,
          done: 4,
          total: 5,
        });
        if (activeTerm) {
          const regRes = await portal(sis.regStatusProc ?? "bwskrsta.P_RegsStatusDisp", {
            method: "POST",
            body: new URLSearchParams({ term_in: activeTerm.code }).toString(),
          });
          if (!regRes.redirectedToSso && !isBannerSessionExpired(regRes.html)) {
            profileMerged = { ...profileMerged, ...parseBannerRegStatus(regRes.html) };
          }
        }
        let holds: StudentHold[] = [];
        const holdRes = await portal(sis.holdsProc ?? "bwskoacc.P_ViewHold");
        if (!holdRes.redirectedToSso && !isBannerSessionExpired(holdRes.html)) {
          holds = parseBannerHolds(holdRes.html);
        }

        const sisSaved = await deps.store.applySisSync({
          universityId,
          meetings,
          exams,
          transcript,
          holds,
          profile: profileMerged,
          sources,
          termLabel,
          syncedAt,
        });
        meetingsSynced = sisSaved.meetingsSynced;
        examsSynced = sisSaved.examsSynced;
        transcriptCoursesSynced = sisSaved.transcriptCoursesSynced;
      }
    }

    // Phase 3: CollegeSource uAchieve Degree Audit (e.g. Carleton myAudit)
    if (uni.audit) {
      const audit = uni.audit;
      emit({
        phase: "fetching",
        message: "Syncing degree audit (myAudit) via shared SSO…",
        done: 5,
        total: 5,
      });
      const listRes = await deps.bridge.fetchPortalPage(
        universityId,
        {
          entryUrl: audit.dashboardUrl,
          expectedOrigin: audit.origin,
          path: audit.listPath,
          method: "GET",
        },
        deps.signal,
      );
      if (!listRes.redirectedToSso && listRes.status === 200) {
        const readHref = parseUAchieveLatestAuditLink(listRes.html);
        if (readHref) {
          const resolvedPath = readHref.startsWith("/")
            ? readHref
            : `/selfservice/audit/${readHref.replace(/^\.\//, "")}`;
          const readRes = await deps.bridge.fetchPortalPage(
            universityId,
            {
              entryUrl: audit.dashboardUrl,
              expectedOrigin: audit.origin,
              path: resolvedPath,
              method: "GET",
            },
            deps.signal,
          );
          if (!readRes.redirectedToSso && readRes.status === 200) {
            const auditSourceId = "src_uachieve_latest" as SourceId;
            const summary = parseUAchieveAuditHtml(readRes.html, auditSourceId);
            await deps.store.applyAuditSync({
              universityId,
              degreeAudit: summary,
              sources: [
                {
                  id: auditSourceId,
                  kind: "uachieve_audit",
                  title: `Degree Audit (${summary.program ?? uni.shortName})`,
                  quote: `Overall GPA: ${summary.overallGpa ?? "N/A"} · Earned: ${summary.earnedCredits ?? "?"}/${summary.requiredCredits ?? "?"} credits · ${summary.requirements.filter((r) => r.status !== "complete").length} requirements still open.`,
                  location: "myAudit (uAchieve)",
                  url: audit.dashboardUrl,
                  observedAt: syncedAt,
                  authority: "official",
                },
              ],
              syncedAt,
            });
          }
        } else {
          await deps.store.saveConnection({
            provider: "uachieve_audit",
            universityId,
            state: "connected",
            lastSuccessAt: syncedAt,
            lastAttemptAt: syncedAt,
            courseCount: 0,
          });
        }
      }
    }

    emit({
      phase: "done",
      message: `Synced ${coursesSynced} courses, ${meetingsSynced} class meetings, and ${examsSynced} exams.`,
      done: 5,
      total: 5,
    });
  } finally {
    await deps.bridge.endSync?.().catch(() => undefined);
  }

  const updated = await deps.store.getSemester();
  return {
    connections: updated.connections,
    coursesSynced,
    meetingsSynced,
    examsSynced,
    transcriptCoursesSynced,
    changesProposed,
  };
}
