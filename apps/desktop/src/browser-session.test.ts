import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface FakeWebContents extends EventEmitter {
  url: string;
  loading: boolean;
  getURL: () => string;
  isLoading: () => boolean;
  stop: () => void;
  setWindowOpenHandler: ReturnType<typeof vi.fn>;
  executeJavaScript: ReturnType<typeof vi.fn>;
}

interface FakeBrowserWindow extends EventEmitter {
  id: number;
  destroyed: boolean;
  webContents: FakeWebContents;
  isDestroyed: () => boolean;
  destroy: () => void;
  close: () => void;
  focus: () => void;
  loadURL: ReturnType<typeof vi.fn>;
}

const createdWindows: FakeBrowserWindow[] = [];
let nextWinId = 1;
let onLoadURLHook: ((win: FakeBrowserWindow, url: string) => void) | null = null;

class MockBrowserWindow extends EventEmitter {
  id = nextWinId++;
  destroyed = false;
  webContents: FakeWebContents;

  constructor(_opts?: unknown) {
    super();
    const wc = Object.assign(new EventEmitter(), {
      url: "about:blank",
      loading: false,
      getURL() {
        return wc.url;
      },
      isLoading() {
        return wc.loading;
      },
      stop() {
        wc.loading = false;
      },
      setWindowOpenHandler: vi.fn(),
      executeJavaScript: vi.fn(async (script: string) => {
        if (script.includes("/d2l/api/versions/")) {
          return { status: 200, data: [{ ProductCode: "lp", LatestVersion: "1.45" }], isJson: true, redirectedToSso: false };
        }
        if (script.includes("/users/whoami")) {
          return { status: 200, data: { Identifier: "1" }, isJson: true, redirectedToSso: false };
        }
        if (script.includes("hasSamlAutoPostForm")) {
          return {
            url: wc.url,
            hasSamlAutoPostForm: false,
            hasInteractiveLoginPrompt: false,
            isSsoButtonPresent: false,
            hasBannerLogoutMarker: false,
          };
        }
        return { status: 200, data: {}, isJson: true, redirectedToSso: false };
      }),
    });
    this.webContents = wc;
    createdWindows.push(this as unknown as FakeBrowserWindow);
  }

  isDestroyed() {
    return this.destroyed;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit("closed");
  }

  close() {
    this.destroy();
  }

  focus() {}

  loadURL = vi.fn(async (url: string) => {
    this.webContents.url = url;
    onLoadURLHook?.(this as unknown as FakeBrowserWindow, url);
  });
}

const mockSession = {
  setUserAgent: vi.fn(),
  webRequest: { onBeforeSendHeaders: vi.fn() },
  setPermissionRequestHandler: vi.fn(),
  setPermissionCheckHandler: vi.fn(),
  cookies: {
    get: vi.fn(async () => []),
    remove: vi.fn(async () => undefined),
    flushStore: vi.fn(async () => undefined),
  },
  clearStorageData: vi.fn(async () => undefined),
  fetch: vi.fn(),
};

vi.mock("electron", () => ({
  app: { userAgentFallback: "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Electron/36.0.0 Safari/537.36" },
  BrowserWindow: MockBrowserWindow,
  session: {
    defaultSession: { setUserAgent: vi.fn() },
    fromPartition: vi.fn(() => mockSession),
  },
}));

const { createElectronBrightspaceBridge } = await import("./browser-session.js");

beforeEach(() => {
  createdWindows.length = 0;
  nextWinId = 1;
  onLoadURLHook = null;
  vi.useRealTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createElectronBrightspaceBridge hidden window lifecycle", () => {
  it("destroys hidden sync window on abort and on load failure", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);

    // 1. Aborted mid-load
    const ac = new AbortController();
    onLoadURLHook = () => {
      queueMicrotask(() => ac.abort());
    };
    const res1 = await bridge.fetchJson("carleton", "/d2l/api/versions/", ac.signal);
    expect(res1.status).toBe(0);
    expect(createdWindows.length).toBeGreaterThanOrEqual(1);
    expect(createdWindows.every((w) => w.isDestroyed())).toBe(true);

    // 2. Main-frame did-fail-load
    createdWindows.length = 0;
    onLoadURLHook = (win, url) => {
      queueMicrotask(() => {
        win.webContents.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", url, true);
      });
    };
    const res2 = await bridge.fetchJson("carleton", "/d2l/api/versions/");
    expect(res2.status).toBe(0);
    expect(createdWindows.length).toBeGreaterThanOrEqual(1);
    expect(createdWindows.every((w) => w.isDestroyed())).toBe(true);
  });

  it("schedules idle teardown after beginSync so a forgotten endSync never leaks a hidden window", async () => {
    vi.useFakeTimers();
    const bridge = createElectronBrightspaceBridge(() => null);
    onLoadURLHook = (win) => {
      queueMicrotask(() => {
        win.webContents.emit("did-finish-load");
      });
    };

    await bridge.beginSync!("carleton");
    expect(createdWindows).toHaveLength(1);
    expect(createdWindows[0]!.isDestroyed()).toBe(false);

    // Advance past the safety idle teardown window; hidden window must self-destruct to 0 MB idle RAM.
    await vi.advanceTimersByTimeAsync(65_000);
    expect(createdWindows[0]!.isDestroyed()).toBe(true);
  });

  it("never orphans a newer sync window when a concurrent checkSession finishes after endSync", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    let resolveWhoami!: (v: unknown) => void;
    let firstWindow = true;

    onLoadURLHook = (win) => {
      if (firstWindow) {
        firstWindow = false;
        const origExec = win.webContents.executeJavaScript;
        let whoamiCalls = 0;
        win.webContents.executeJavaScript = vi.fn((script: string) => {
          if (script.includes("/users/whoami")) {
            whoamiCalls += 1;
            if (whoamiCalls === 2) {
              // Second whoami is inside checkSession's verifyAuthenticatedInWindow: pause here.
              return new Promise((r) => {
                resolveWhoami = r;
              });
            }
          }
          return origExec(script);
        });
      }
      queueMicrotask(() => {
        win.webContents.emit("did-finish-load");
      });
    };

    const checkPromise = bridge.checkSession("carleton");
    // Wait until checkSession is paused inside verifyAuthenticatedInWindow
    await vi.waitFor(() => expect(resolveWhoami).toBeDefined());

    // Meanwhile, endSync clears the first slot and a new beginSync creates a second window in a fresh slot.
    await bridge.endSync!();
    await bridge.beginSync!("carleton");
    expect(createdWindows).toHaveLength(2);
    const secondWin = createdWindows[1]!;
    expect(secondWin.isDestroyed()).toBe(false);

    // Now let the first checkSession finish; its finally must NOT delete the second slot from windowSlots.
    resolveWhoami({ status: 200, data: { Identifier: "1" }, isJson: true, redirectedToSso: false });
    await checkPromise;

    // A subsequent endSync MUST still find and destroy the second window!
    await bridge.endSync!();
    expect(secondWin.isDestroyed()).toBe(true);
  });
});

describe("openSignInWindow load errors", () => {
  it("retries a reset SSO hop from a fresh sign-in, not the stale SAMLRequest URL, and suggests pausing a VPN", async () => {
    const bridge = createElectronBrightspaceBridge(() => null);
    const staleSsoUrl = "https://cufed.carleton.ca/adfs/ls/?SAMLRequest=stale123&RelayState=%2fd2l%2fhome";
    onLoadURLHook = (win, url) => {
      if (url.startsWith("data:")) return;
      queueMicrotask(() => {
        win.webContents.emit("did-fail-load", {}, -101, "ERR_CONNECTION_RESET", staleSsoUrl, true);
      });
    };

    const signIn = bridge.openSignInWindow("carleton");
    const win = await vi.waitFor(() => {
      const w = createdWindows[0];
      expect(w?.webContents.url.startsWith("data:text/html")).toBe(true);
      return w!;
    });
    const html = decodeURIComponent(win.webContents.url.slice(win.webContents.url.indexOf(",") + 1));

    expect(html).toContain('<a class="btn" href="https://brightspace.carleton.ca/d2l/home">Try again</a>');
    expect(html).not.toMatch(/href="[^"]*SAMLRequest/);
    expect(html).toContain("ERR_CONNECTION_RESET (-101)");
    expect(html).toContain("https://cufed.carleton.ca/adfs/ls/?SAMLRequest=stale123&amp;RelayState=%2fd2l%2fhome");
    expect(html).toMatch(/pause it or exclude Hayzen/);
    expect(html).toMatch(/personal VPN/);

    win.close();
    await signIn;
  });
});
