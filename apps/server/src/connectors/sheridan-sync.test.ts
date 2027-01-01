import { getUniversity } from "@hayzen/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PortalFetchResult, SemesterStore } from "../interfaces.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import { HAYZEN_TOOLS } from "../tools/registry.js";
import {
  syncPeopleSoftAudit,
  syncPeopleSoftSis,
  type PeopleSoftSyncContext,
} from "./peoplesoft-sync.js";

afterEach(() => cleanupTempDirs());

// Synthetic myStudentCentre Fluid pages; no real student data.
const page = (inner: string) => `<html><body>${inner}</body></html>`;
const span = (id: string, text: string) => `<span id="${id}">${text}</span>`;
const historyRow = (n: number, code: string, term: string, status: string, grade = "") =>
  span(`SSR_CLASS_BTN$${n}`, code) +
  span(`DERIVED_SSS_HST_SSR_CLASSNAME_LONG$83$$${n}`, "Sample class") +
  `<div id="win6divDERIVED_SSR_FL_SS_MESSAGE_LONG$${n}">${term}</div>` +
  span(`DERIVED_SSS_HST_CRSE_GRADE_OFF$${n}`, grade) +
  span(`DERIVED_SSS_HST_UNT_TAKEN$${n}`, "3.00") +
  `<div id="win6divDERIVED_SSS_HST_SSR_STATUS_LONG$${n}"><img alt="${status}"></div>`;
const schedule = page(
  span("TERM_VAL_TBL_DESCR", "Winter 2027") +
    `<div id="win6divSSR_SBJCT_LVL1_row$0">` +
    span("DERIVED_SSR_FL_SSR_SCRTAB_DTLS$0", "TEST 12345 Example class") +
    span("DERIVED_SSR_FL_SSR_DRV_STAT$392$$0", "Enrolled") +
    span("DERIVED_SSR_FL_SSR_SBJ_CAT_NBR$355$$0", "Lecture - Section X01") +
    span("DERIVED_SSR_FL_SSR_DAYS1$0", "Days: Friday") +
    span("DERIVED_SSR_FL_SSR_DAYSTIMES1$0", "Times: 13:00 to 14:00") +
    `</div>`,
);
const lastRow = historyRow(2, "TEST 12346", "Summer 2027", "In Progress");
const history = page(
  historyRow(0, "TEST 10101", "Fall 2026", "Taken", "90") +
    historyRow(1, "TEST 12345", "Winter 2027", "In Progress") +
    lastRow,
);
const auditRow = (n: number, title: string, status: string) =>
  span(`DERIVED_SAA_FL_SAA_DESCR80$${n}`, title) + span(`DERIVED_SAA_FL_DESCR$${n}`, status);
const secondSemester = auditRow(1, "Semester B", "Not Satisfied");
const auditPage = page(auditRow(0, "Semester A", "Satisfied") + secondSemester);

const before = (html: string, part: string) => html.slice(0, html.indexOf(part));
const result = (html: string): PortalFetchResult => ({
  status: 200,
  html,
  finalUrl: "https://campus.sheridancollege.ca/",
  redirectedToSso: false,
});

function setup(pages: { history?: string; audit?: string } = {}) {
  const uni = getUniversity("sheridan");
  const applySisSync = vi.fn<SemesterStore["applySisSync"]>().mockResolvedValue({
    meetingsSynced: 1,
    examsSynced: 0,
    transcriptCoursesSynced: 1,
  });
  const applyAuditSync = vi.fn<SemesterStore["applyAuditSync"]>();
  const saveConnection = vi.fn<SemesterStore["saveConnection"]>();
  const fetchPortalPage = vi.fn<PeopleSoftSyncContext["fetchPortalPage"]>(async (_id, { path }) =>
    result(
      path.includes("SSR_VW_CLASS_FL")
        ? schedule
        : path.includes("SSR_CRSE_HIST_FL")
          ? (pages.history ?? history)
          : path.includes("SAA_ACAD_PROG_FL")
            ? (pages.audit ?? auditPage)
            : page(""),
    ),
  );
  const ctx: PeopleSoftSyncContext = {
    store: { applySisSync, applyAuditSync, saveConnection } as unknown as SemesterStore,
    fetchPortalPage,
    universityId: uni.id,
    uni,
    syncedAt: "2027-01-10T12:00:00Z",
    emit: vi.fn(),
    lookupCourseId: () => undefined,
    normCode: (code) => code.replace(/\s/g, ""),
  };
  const { sis, audit } = uni;
  if (sis?.driver !== "peoplesoft_cs" || audit?.driver !== "peoplesoft_cs")
    throw new Error("Expected PeopleSoft manifests");
  return {
    applySisSync,
    applyAuditSync,
    saveConnection,
    fetchPortalPage,
    syncSis: () => syncPeopleSoftSis(ctx, sis, undefined),
    syncAudit: () => syncPeopleSoftAudit(ctx, audit, undefined),
  };
}

const failed = expect.objectContaining({ state: "error" });

describe("Sheridan registrations and history", () => {
  it("saves each registration once from the timetable and the history", async () => {
    const t = setup();
    await t.syncSis();
    const saved = t.applySisSync.mock.calls[0]![0];
    expect(saved.registrations).toEqual([
      { term: "Winter 2027", code: "TEST 12345", name: "Example class" },
      { term: "Spring/Summer 2027", code: "TEST 12346", name: "Sample class" },
    ]);
    expect(saved.transcript).toHaveLength(1);
    expect(saved.meetings).toHaveLength(1);
  });

  it("gives the assistant registrations, filtered by course", async () => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    try {
      await store.updateSettings({ universityId: "sheridan" });
      const t = setup();
      await t.syncSis();
      await store.applySisSync(t.applySisSync.mock.calls[0]![0]);
      const tool = HAYZEN_TOOLS.find((x) => x.name === "get_class_schedule")!;
      const ask = async (args: Record<string, unknown>) => (await tool.execute(args, store)).data;
      expect(await ask({})).toMatchObject({
        registrations: [{ code: "TEST 12345" }, { code: "TEST 12346" }],
      });
      expect(await ask({ courseCode: "test12346" })).toMatchObject({
        registrations: [{ code: "TEST 12346" }],
      });
      expect(await ask({ courseCode: "TEST 99999" })).not.toHaveProperty("registrations");
    } finally {
      await store.close();
    }
  });

  it("reads the history page once even when it links to itself", async () => {
    const link =
      '<a href="/psc/SHCOCP1D/EMPLOYEE/SA/c/SSR_STUDENT_ACAD_REC_FL.SSR_CRSE_HIST_FL.GBL?Page=SSR_CRSE_HIST_FL&amp;x=1">Course History</a>';
    const t = setup({ history: history.replace("</body>", `${link}</body>`) });
    await t.syncSis();
    const asked = t.fetchPortalPage.mock.calls.map(([, { path }]) => path);
    expect(asked.filter((path) => path.includes("SSR_CRSE_HIST_FL"))).toHaveLength(1);
  });

  it("keeps saved registrations when the history page has no rows", async () => {
    const t = setup({ history: page("Please try again later.") });
    await t.syncSis();
    expect(t.applySisSync.mock.calls[0]![0]).not.toHaveProperty("registrations");
  });

  it("saves nothing from a history page that was cut off", async () => {
    const t = setup({ history: before(history, lastRow) });
    await t.syncSis();
    expect(t.applySisSync).not.toHaveBeenCalled();
    expect(t.saveConnection).toHaveBeenCalledWith(failed);
  });
});

describe("Sheridan Academic Progress", () => {
  it("saves a complete report", async () => {
    const t = setup();
    await t.syncAudit();
    expect(t.applyAuditSync.mock.calls[0]![0].degreeAudit.requirements).toHaveLength(2);
  });

  it("does not replace the saved audit with a report that was cut off", async () => {
    const t = setup({ audit: before(auditPage, secondSemester) });
    await t.syncAudit();
    expect(t.applyAuditSync).not.toHaveBeenCalled();
    expect(t.saveConnection).toHaveBeenCalledWith(failed);
  });
});
