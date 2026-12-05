import { app, BrowserWindow, session, type Session } from "electron";
import type { UniversityId } from "@hayzen/contracts";
import { isBrightspaceHomeUrl, UNIVERSITIES } from "@hayzen/core";
import type { BrightspaceBridge, BrightspaceFetchResult } from "@hayzen/server";

const PARTITION_PREFIX = "persist:hayzen-brightspace-";

const GREASE_CHARS = [" ", "(", ":", "-", ".", "/", ")", ";", "=", "?", "_"];
const GREASE_VERSIONS = ["8", "99", "24"];

/**
 * Low-entropy Sec-CH-UA client hints matching Chromium (adapted from t3code BrowserSession.ts:74-93).
 * Ensures Microsoft Entra / Duo / Brightspace SSO never sees an Electron UA mismatch.
 */
function lowEntropyClientHints(chromeVersion: string, platform: NodeJS.Platform): Record<string, string> {
  const major = Number.parseInt(chromeVersion, 10) || 136;
  const grease = `"Not${GREASE_CHARS[major % 11]}A${GREASE_CHARS[(major + 1) % 11]}Brand";v="${GREASE_VERSIONS[major % 3]}"`;
  const chromium = `"Chromium";v="${major}"`;
  return {
    "sec-ch-ua": major % 2 === 0 ? `${grease}, ${chromium}` : `${chromium}, ${grease}`,
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": `"${platform === "darwin" ? "macOS" : platform === "win32" ? "Windows" : "Linux"}"`,
  };
}

function chromeUserAgent(nativeUserAgent: string, chromeVersion: string): string {
  const major = Number.parseInt(chromeVersion, 10) || 136;
  return nativeUserAgent.replace(
    /\(KHTML, like Gecko\) .* Safari\/537\.36$/,
    `(KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
  );
}

const ALLOWED_PERMISSIONS = new Set(["clipboard-sanitized-write", "fullscreen"]);

/**
 * Persistent Electron BrowserSession + low-RAM BrightspaceBridge.
 *
 * Why same-origin execution inside a short-lived hidden BrowserWindow during sync:
 * Brightspace sets SameSite=Lax/Strict session cookies (d2lSessionVal / d2lSecureSessionVal)
 * that Chromium omits on out-of-page `session.fetch()` calls from Electron main, causing HTTP 403.
 * Running `fetch(apiPath, { credentials: "include" })` inside a hidden same-origin Brightspace
 * window makes every call a 100% genuine same-origin Chromium request, and destroying that hidden
 * window immediately in `endSync()` keeps idle RAM overhead at 0 MB.
 */
export function createElectronBrightspaceBridge(getParentWindow: () => BrowserWindow | null): BrightspaceBridge {
  const configuredPartitions = new Map<string, Session>();
  let activeSignInWindow: BrowserWindow | null = null;
  let syncWindow: BrowserWindow | null = null;
  let syncUniversityId: UniversityId | null = null;
  let syncIdleTimer: ReturnType<typeof setTimeout> | undefined;

  const getPersistentSession = (universityId: UniversityId): Session => {
    const partition = `${PARTITION_PREFIX}${universityId}`;
    const cached = configuredPartitions.get(partition);
    if (cached) return cached;

    const nativeUa = app.userAgentFallback;
    const cleanUa = chromeUserAgent(nativeUa, process.versions.chrome);
    if (cleanUa !== nativeUa) {
      session.defaultSession.setUserAgent(nativeUa);
      app.userAgentFallback = cleanUa;
    }

    const bsSession = session.fromPartition(partition);
    bsSession.setUserAgent(cleanUa);

    const clientHints = lowEntropyClientHints(process.versions.chrome, process.platform);
    bsSession.webRequest.onBeforeSendHeaders(
      { urls: ["https://*/*"] },
      ({ resourceType, requestHeaders }, callback) => {
        if (
          (resourceType === "mainFrame" || resourceType === "subFrame") &&
          !Object.keys(requestHeaders).some((k) => k.toLowerCase() === "sec-ch-ua")
        ) {
          callback({ requestHeaders: { ...requestHeaders, ...clientHints } });
          return;
        }
        callback({});
      },
    );

    bsSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(ALLOWED_PERMISSIONS.has(permission));
    });
    bsSession.setPermissionCheckHandler((_wc, permission) => {
      return ALLOWED_PERMISSIONS.has(permission);
    });

    configuredPartitions.set(partition, bsSession);
    return bsSession;
  };

  const destroySyncWindow = () => {
    clearTimeout(syncIdleTimer);
    syncIdleTimer = undefined;
    const w = syncWindow;
    syncWindow = null;
    syncUniversityId = null;
    if (w && !w.isDestroyed()) w.destroy();
  };

  const executeSameOriginFetch = async (
    win: BrowserWindow,
    apiPath: string,
  ): Promise<BrightspaceFetchResult> => {
    const script = `(async () => {
      try {
        const r = await fetch(${JSON.stringify(apiPath)}, {
          method: "GET",
          credentials: "include",
          redirect: "manual",
          headers: { accept: "application/json" },
        });
        if (r.type === "opaqueredirect" || (r.status >= 300 && r.status < 400)) {
          return { status: r.status || 302, data: null, isJson: false, redirectedToSso: true };
        }
        if (r.status === 401) {
          return { status: 401, data: null, isJson: false, redirectedToSso: true };
        }
        const ct = r.headers.get("content-type") || "";
        const text = await r.text();
        if (!ct.includes("json")) {
          const loginHtml = /<html|sign\\s*in|microsoftonline|duosecurity|d2l\\/login/i.test(text.slice(0, 2000));
          return { status: r.status, data: null, isJson: false, redirectedToSso: loginHtml };
        }
        try {
          return { status: r.status, data: JSON.parse(text), isJson: true, redirectedToSso: false };
        } catch {
          return { status: r.status, data: null, isJson: false, redirectedToSso: false };
        }
      } catch {
        return { status: 0, data: null, isJson: false, redirectedToSso: false };
      }
    })()`;
    return (await win.webContents.executeJavaScript(script, true)) as BrightspaceFetchResult;
  };

  const ensureSyncWindow = async (
    universityId: UniversityId,
  ): Promise<{ win: BrowserWindow | null; redirectedToSso: boolean }> => {
    clearTimeout(syncIdleTimer);
    if (syncWindow && !syncWindow.isDestroyed() && syncUniversityId === universityId) {
      if (isBrightspaceHomeUrl(syncWindow.webContents.getURL(), universityId)) {
        return { win: syncWindow, redirectedToSso: false };
      }
      destroySyncWindow();
    } else if (syncWindow) {
      destroySyncWindow();
    }

    const bsSession = getPersistentSession(universityId);
    const origin = UNIVERSITIES[universityId].brightspaceOrigin;
    const win = new BrowserWindow({
      width: 1024,
      height: 700,
      show: false,
      webPreferences: {
        session: bsSession,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    syncWindow = win;
    syncUniversityId = universityId;

    try {
      await win.loadURL(`${origin}/d2l/home`);
    } catch {
      // Redirects or aborted subresources can throw on loadURL; check final URL below
    }

    if (win.isDestroyed()) return { win: null, redirectedToSso: false };
    const landedUrl = win.webContents.getURL();
    if (!isBrightspaceHomeUrl(landedUrl, universityId)) {
      destroySyncWindow();
      return { win: null, redirectedToSso: true };
    }
    return { win, redirectedToSso: false };
  };

  const beginSync = async (universityId: UniversityId): Promise<void> => {
    await ensureSyncWindow(universityId);
  };

  const endSync = async (): Promise<void> => {
    destroySyncWindow();
  };

  const fetchJson = async (
    universityId: UniversityId,
    apiPath: string,
    signal?: AbortSignal,
  ): Promise<BrightspaceFetchResult> => {
    if (signal?.aborted) {
      return { status: 0, data: null, isJson: false, redirectedToSso: false };
    }
    const { win, redirectedToSso } = await ensureSyncWindow(universityId);
    if (redirectedToSso || !win) {
      return { status: 401, data: null, isJson: false, redirectedToSso: true };
    }

    // Auto-destroy hidden window if caller didn't wrap in beginSync/endSync
    clearTimeout(syncIdleTimer);
    syncIdleTimer = setTimeout(destroySyncWindow, 15_000);

    return executeSameOriginFetch(win, apiPath);
  };

  const verifyAuthenticatedInWindow = async (win: BrowserWindow): Promise<boolean> => {
    const versions = await executeSameOriginFetch(win, "/d2l/api/versions/");
    if (versions.status !== 200 || !versions.isJson || !Array.isArray(versions.data)) return false;
    const lp = (versions.data as Array<{ ProductCode?: string; LatestVersion?: string }>).find(
      (v) => v.ProductCode === "lp",
    )?.LatestVersion;
    if (!lp || !/^\d+\.\d+$/.test(lp)) return false;
    const whoami = await executeSameOriginFetch(win, `/d2l/api/lp/${lp}/users/whoami`);
    return whoami.status === 200 && whoami.isJson && !whoami.redirectedToSso;
  };

  const checkSession = async (universityId: UniversityId): Promise<boolean> => {
    try {
      const { win, redirectedToSso } = await ensureSyncWindow(universityId);
      if (redirectedToSso || !win) return false;
      return await verifyAuthenticatedInWindow(win);
    } catch {
      return false;
    } finally {
      destroySyncWindow();
    }
  };

  const openSignInWindow = async (universityId: UniversityId): Promise<void> => {
    if (activeSignInWindow && !activeSignInWindow.isDestroyed()) {
      activeSignInWindow.focus();
      return;
    }

    const bsSession = getPersistentSession(universityId);
    const origin = UNIVERSITIES[universityId].brightspaceOrigin;
    const parent = getParentWindow();

    await new Promise<void>((resolve) => {
      const win = new BrowserWindow({
        width: 1040,
        height: 760,
        title: `Sign in to ${UNIVERSITIES[universityId].shortName} Brightspace — Hayzen`,
        ...(parent ? { parent } : {}),
        autoHideMenuBar: true,
        backgroundColor: "#f6f2e9",
        webPreferences: {
          session: bsSession,
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
        },
      });
      activeSignInWindow = win;

      let settled = false;
      const finish = async () => {
        if (settled) return;
        settled = true;
        try {
          await bsSession.cookies.flushStore();
        } catch {
          // Non-fatal flush error
        }
        if (!win.isDestroyed()) win.close();
        activeSignInWindow = null;
        resolve();
      };

      const checkLanded = async (navUrl: string) => {
        if (settled || win.isDestroyed() || !isBrightspaceHomeUrl(navUrl, universityId)) return;
        try {
          // Verify real authenticated session inside the same-origin Brightspace window
          if (await verifyAuthenticatedInWindow(win)) {
            void finish();
          }
        } catch {
          // Wait for next navigation event
        }
      };

      win.webContents.on("did-navigate", (_event, url) => {
        void checkLanded(url);
      });
      win.webContents.on("did-navigate-in-page", (_event, url) => {
        void checkLanded(url);
      });
      win.webContents.on("did-finish-load", () => {
        if (!win.isDestroyed()) void checkLanded(win.webContents.getURL());
      });
      win.on("closed", () => {
        activeSignInWindow = null;
        if (!settled) {
          settled = true;
          resolve();
        }
      });

      void win.loadURL(`${origin}/d2l/home`);
    });
  };

  const clearSession = async (universityId: UniversityId): Promise<void> => {
    destroySyncWindow();
    const bsSession = getPersistentSession(universityId);
    await bsSession.clearStorageData({
      storages: ["cookies", "localstorage", "indexdb", "serviceworkers", "cachestorage"],
    });
  };

  return {
    openSignInWindow,
    checkSession,
    beginSync,
    endSync,
    fetchJson,
    clearSession,
  };
}
