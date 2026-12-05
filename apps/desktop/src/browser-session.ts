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
 * Persistent Electron BrowserSession + zero-extra-renderer BrightspaceBridge.
 *
 * RAM discipline:
 * - Background Brightspace sync uses `partitionSession.fetch()` directly — 0 extra Chromium renderers.
 * - The native sign-in BrowserWindow is created lazily on demand and destroyed immediately once
 *   the student lands on Brightspace Home (or closes the window), freeing 100% of its renderer RAM.
 */
export function createElectronBrightspaceBridge(getParentWindow: () => BrowserWindow | null): BrightspaceBridge {
  const configuredPartitions = new Map<string, Session>();
  let activeSignInWindow: BrowserWindow | null = null;

  const getPersistentSession = (universityId: UniversityId): Session => {
    const partition = `${PARTITION_PREFIX}${universityId}`;
    const cached = configuredPartitions.get(partition);
    if (cached) return cached;

    // Pin defaultSession first, then set app-wide fallback so Service Workers agree on Chrome UA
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

  const fetchJson = async (
    universityId: UniversityId,
    apiPath: string,
    signal?: AbortSignal,
  ): Promise<BrightspaceFetchResult> => {
    const origin = UNIVERSITIES[universityId].brightspaceOrigin;
    const bsSession = getPersistentSession(universityId);
    const url = `${origin}${apiPath}`;

    const response = await bsSession.fetch(url, {
      method: "GET",
      credentials: "include",
      redirect: "manual",
      headers: {
        accept: "application/json",
      },
      ...(signal ? { signal } : {}),
    });

    if (response.status >= 300 && response.status < 400) {
      return { status: response.status, data: null, isJson: false, redirectedToSso: true };
    }
    if (response.status === 401) {
      return { status: 401, data: null, isJson: false, redirectedToSso: true };
    }

    const contentType = response.headers.get("content-type") ?? "";
    const text = await response.text();
    if (!contentType.includes("json")) {
      const looksLikeLoginHtml = /<html|sign\s*in|microsoftonline|duosecurity|d2l\/login/i.test(
        text.slice(0, 2000),
      );
      return {
        status: response.status,
        data: null,
        isJson: false,
        redirectedToSso: looksLikeLoginHtml,
      };
    }

    try {
      return {
        status: response.status,
        data: JSON.parse(text),
        isJson: true,
        redirectedToSso: false,
      };
    } catch {
      return { status: response.status, data: null, isJson: false, redirectedToSso: false };
    }
  };

  const checkSession = async (universityId: UniversityId): Promise<boolean> => {
    try {
      const res = await fetchJson(universityId, "/d2l/api/versions/");
      return res.status === 200 && res.isJson && !res.redirectedToSso;
    } catch {
      return false;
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
        if (!isBrightspaceHomeUrl(navUrl, universityId)) return;
        // Double-check API access before closing so we never close on a partial redirect
        const ok = await checkSession(universityId);
        if (ok) void finish();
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
    const bsSession = getPersistentSession(universityId);
    await bsSession.clearStorageData({
      storages: ["cookies", "localstorage", "indexdb", "serviceworkers", "cachestorage"],
    });
  };

  return {
    openSignInWindow,
    checkSession,
    fetchJson,
    clearSession,
  };
}
