import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { ConnectionProvider, RpcServerFrame, SyncProgressEvent } from "@hayzen/contracts";
import { createBrightspaceService } from "./brightspace/sync.js";
import { syncUniversityAll } from "./connectors/university-sync.js";
import type { AiService, BrightspaceBridge, PortalFetchOptions, PortalFetchResult } from "./interfaces.js";
import { startRpcServer } from "./rpc/ws-server.js";
import { createDevFileSecretStore } from "./secrets/file-secret-store.js";
import { createSqliteSemesterStore } from "./store/sqlite-store.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "hayzen-sync-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const stubAi: AiService = {
  listProviders: async () => [],
  saveProvider: async () => {
    throw new Error("not used");
  },
  testProvider: async () => ({ ok: true, message: "ok" }),
  removeProvider: async () => {
    throw new Error("not used");
  },
  chatGptStatus: async () => ({ signedIn: false, inProgress: false }),
  chatGptSignIn: async () => ({ signedIn: false, inProgress: false }),
  chatGptSignOut: async () => ({ signedIn: false, inProgress: false }),
  async *streamChat() {
    // noop
  },
  cancelChat: () => false,
};

function makeWorkingBrightspaceJsonHandler(onCall?: (path: string) => void) {
  return async (_uni: string, path: string) => {
    onCall?.(path);
    if (path === "/d2l/api/versions/") {
      return {
        status: 200,
        isJson: true,
        redirectedToSso: false,
        data: [
          { ProductCode: "lp", LatestVersion: "1.45" },
          { ProductCode: "le", LatestVersion: "1.75" },
        ],
      };
    }
    if (path.includes("/enrollments/myenrollments/")) {
      const nowYear = new Date().getFullYear();
      return {
        status: 200,
        isJson: true,
        redirectedToSso: false,
        data: {
          PagingInfo: { HasMoreItems: false, Bookmark: "" },
          Items: [
            {
              OrgUnit: {
                Id: 100001,
                Name: `SYNTH 1001 A Synthetic Course Fall ${nowYear}`,
                Code: `SYNTH1001A_${nowYear}`,
              },
              Access: {
                IsActive: true,
                CanAccess: true,
                StartDate: `${nowYear}-09-01T00:00:00Z`,
                EndDate: `${nowYear}-12-20T00:00:00Z`,
              },
            },
          ],
        },
      };
    }
    return { status: 200, isJson: true, redirectedToSso: false, data: [] };
  };
}

describe("truthful multi-platform sync & single-SSO connect", () => {
  it("records audit failures truthfully and tags every progress event with platform", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    let endSyncCount = 0;

    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => {
        endSyncCount += 1;
      },
      fetchJson: makeWorkingBrightspaceJsonHandler(),
      fetchPortalPage: async (_uni, opts: PortalFetchOptions): Promise<PortalFetchResult> => {
        if (opts.expectedOrigin === "https://central.carleton.ca") {
          return {
            status: 200,
            html: `<html><select name="term_in"><option value="202630">Fall 2026</option></select></html>`,
            finalUrl: `${opts.expectedOrigin}${opts.path}`,
            redirectedToSso: false,
          };
        }
        // Simulate Degree Audit SSO redirect failure
        return {
          status: 401,
          html: "",
          finalUrl: "https://cufed.carleton.ca/adfs/ls/",
          redirectedToSso: true,
        };
      },
      clearSession: async () => undefined,
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      const events: SyncProgressEvent[] = [];
      brightspace.subscribeProgress((e) => events.push(e));

      const result = await syncUniversityAll({
        store,
        bridge,
        brightspace,
        universityId: "carleton",
        onProgress: brightspace.emitProgress,
      });

      const byProvider = new Map(result.connections.map((c) => [c.provider, c]));
      expect(byProvider.get("brightspace")?.state).toBe("connected");
      expect(byProvider.get("brightspace")?.lastSuccessAt).toBeTruthy();
      expect(byProvider.get("banner_sis")?.state).toBe("connected");
      expect(byProvider.get("banner_sis")?.lastSuccessAt).toBeTruthy();
      // Audit failure MUST be recorded instead of staying "Not connected"
      expect(byProvider.get("uachieve_audit")?.state).toBe("needs_reauth");
      expect(byProvider.get("uachieve_audit")?.error).toMatch(/myAudit|degree audit/i);
      // No row left syncing
      expect(result.connections.every((c) => c.state !== "syncing")).toBe(true);
      // Every progress event names its platform
      expect(events.length).toBeGreaterThan(0);
      expect(events.every((e) => e.platform !== undefined)).toBe(true);
      expect(new Set(events.map((e) => e.platform))).toEqual(
        new Set(["brightspace", "banner_sis", "uachieve_audit"]),
      );
      expect(endSyncCount).toBeGreaterThan(0);
    } finally {
      await store.close();
    }
  });

  it("stops swallowing Brightspace errors while still recording truthful states for every platform", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });

    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      endSync: async () => undefined,
      fetchJson: async () => ({
        status: 503,
        data: null,
        isJson: false,
        redirectedToSso: false,
      }),
      fetchPortalPage: async (_uni, opts) => {
        if (opts.expectedOrigin === "https://carleton.uachieve.com") {
          throw new Error("Audit host unreachable");
        }
        return { status: 502, html: "", finalUrl: opts.entryUrl, redirectedToSso: false };
      },
      clearSession: async () => undefined,
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      await expect(
        syncUniversityAll({
          store,
          bridge,
          brightspace,
          universityId: "carleton",
          onProgress: brightspace.emitProgress,
        }),
      ).rejects.toThrow(/HTTP 503/);

      const sem = await store.getSemester();
      const byProvider = new Map(sem.connections.map((c) => [c.provider, c]));
      expect(byProvider.get("brightspace")?.state).toBe("error");
      expect(byProvider.get("brightspace")?.error).toMatch(/HTTP 503/);
      expect(byProvider.get("banner_sis")?.state).toBe("error");
      expect(byProvider.get("banner_sis")?.error).toMatch(/HTTP 502/);
      expect(byProvider.get("uachieve_audit")?.state).toBe("error");
      expect(byProvider.get("uachieve_audit")?.error).toMatch(/Audit host unreachable/);
      expect(sem.connections.every((c) => c.state !== "syncing")).toBe(true);
    } finally {
      await store.close();
    }
  });

  it("silently establishes SIS and audit sessions after sign-in and supports per-platform sign-in via brightspace.connect RPC", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const secrets = createDevFileSecretStore(dir);
    const openedPlatforms: Array<ConnectionProvider | undefined> = [];
    const warmedOrigins: string[] = [];
    let endSyncCalled = 0;

    const bridge: BrightspaceBridge = {
      openSignInWindow: async (_uni, platform) => {
        openedPlatforms.push(platform);
      },
      checkSession: async () => true,
      endSync: async () => {
        endSyncCalled += 1;
      },
      fetchJson: makeWorkingBrightspaceJsonHandler(),
      fetchPortalPage: async (_uni, opts) => {
        warmedOrigins.push(opts.expectedOrigin);
        return {
          status: 200,
          html: "<html><body>OK</body></html>",
          finalUrl: `${opts.expectedOrigin}${opts.path}`,
          redirectedToSso: false,
        };
      },
      clearSession: async () => undefined,
    };

    const brightspace = createBrightspaceService({ store, bridge });
    const rpc = await startRpcServer({
      version: "2.0.0-test",
      store,
      secrets,
      brightspace,
      bridge,
      ai: stubAi,
    });

    const callRpc = (method: string, params: Record<string, unknown>) =>
      new Promise<RpcServerFrame>((resolve, reject) => {
        const ws = new WebSocket(`${rpc.wsUrl}?token=${rpc.token}`, {
          headers: { Origin: "app://hayzen" },
        });
        ws.once("error", reject);
        ws.once("open", () => {
          ws.send(JSON.stringify({ type: "request", id: "req-1", method, params }));
        });
        ws.once("message", (data) => {
          ws.close();
          resolve(JSON.parse(String(data)) as RpcServerFrame);
        });
      });

    try {
      // 1. Default brightspace.connect warms Brightspace, SIS, and Audit in one sign-in
      const conn = await brightspace.connect("carleton");
      expect(conn.provider).toBe("brightspace");
      expect(conn.state).toBe("connected");
      expect(warmedOrigins).toEqual([
        "https://central.carleton.ca",
        "https://carleton.uachieve.com",
      ]);
      expect(endSyncCalled).toBeGreaterThan(0);

      const sem = await store.getSemester();
      const byProvider = new Map(sem.connections.map((c) => [c.provider, c]));
      expect(byProvider.get("brightspace")?.state).toBe("connected");
      expect(byProvider.get("banner_sis")?.state).toBe("connected");
      expect(byProvider.get("uachieve_audit")?.state).toBe("connected");

      // 2. Per-platform sign-in via brightspace.connect({ universityId, platform: "banner_sis" })
      const sisResp = await callRpc("brightspace.connect", {
        universityId: "carleton",
        platform: "banner_sis",
      });
      expect(sisResp.type).toBe("response");
      if (sisResp.type === "response" && sisResp.ok) {
        expect((sisResp.result as { provider: string; state: string }).provider).toBe("banner_sis");
        expect((sisResp.result as { provider: string; state: string }).state).toBe("connected");
      }
      expect(openedPlatforms).toEqual(["brightspace", "banner_sis"]);

      // 3. Invalid platform rejected cleanly with Invalid error code
      const badResp = await callRpc("brightspace.connect", {
        universityId: "carleton",
        platform: "invalid_platform",
      });
      expect(badResp.type).toBe("response");
      if (badResp.type === "response") {
        expect(badResp.ok).toBe(false);
        if (!badResp.ok) expect(badResp.error.code).toBe("Invalid");
      }
    } finally {
      await rpc.close();
      await store.close();
    }
  });

  it("caps per-course Brightspace D2L concurrency at 2", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    let activeCourseFetches = 0;
    let peakCourseFetches = 0;
    const baseFetch = makeWorkingBrightspaceJsonHandler();

    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => undefined,
      fetchJson: async (uni, path) => {
        const isCourseCall = /\/d2l\/api\/le\/\d+\.\d+\/\d+\//.test(path);
        if (isCourseCall) {
          activeCourseFetches += 1;
          peakCourseFetches = Math.max(peakCourseFetches, activeCourseFetches);
          await new Promise((r) => setTimeout(r, 20));
        }
        try {
          return await baseFetch(uni, path);
        } finally {
          if (isCourseCall) activeCourseFetches -= 1;
        }
      },
      clearSession: async () => undefined,
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      await brightspace.syncNow("carleton");
      expect(peakCourseFetches).toBeGreaterThan(0);
      expect(peakCourseFetches).toBeLessThanOrEqual(2);
    } finally {
      await store.close();
    }
  });
});
