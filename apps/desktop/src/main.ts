import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { app, BrowserWindow, ipcMain, Menu, nativeTheme, net, protocol, shell } from "electron";
import { PROTOCOL_VERSION, type HayzenDesktopBootstrap, type UniversityId } from "@hayzen/contracts";
import { createServer, type HayzenServerInstance } from "@hayzen/server";
import { createElectronBrightspaceBridge } from "./browser-session.js";
import { createElectronSafeStorage } from "./safe-storage.js";

const currentDir = __dirname;
const bootStartMs = performance.now();

// Register stable app://hayzen origin before app.whenReady() so WS Origin checks are strict
protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

interface WindowBounds {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized?: boolean;
}

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

// Frameless title bar, adapted from t3code apps/desktop/src/window/DesktopWindow.ts:56-98, 336-357.
// The renderer draws the bar; Windows/Linux keep native caption buttons via the overlay.
const TITLEBAR_HEIGHT = 40;
const TITLEBAR_COLOR = "#01000000"; // #00000000 does not work correctly on Linux
const TITLEBAR_LIGHT_SYMBOL_COLOR = "#1f2937";
const TITLEBAR_DARK_SYMBOL_COLOR = "#f8fafc";
const MACOS_TOPBAR_HEIGHT = 48;
const MACOS_WINDOW_BUTTON_RADIUS = 6;

function titleBarOverlay(dark: boolean) {
  return {
    color: TITLEBAR_COLOR,
    height: TITLEBAR_HEIGHT,
    symbolColor: dark ? TITLEBAR_DARK_SYMBOL_COLOR : TITLEBAR_LIGHT_SYMBOL_COLOR,
  };
}

function titleBarOptions(dark: boolean): Electron.BrowserWindowConstructorOptions {
  if (process.platform === "darwin") {
    return {
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 16, y: MACOS_TOPBAR_HEIGHT / 2 - MACOS_WINDOW_BUTTON_RADIUS },
    };
  }
  return { titleBarStyle: "hidden", titleBarOverlay: titleBarOverlay(dark) };
}

const isDev = Boolean(process.env.HAYZEN_DEV_URL);
const devUrl = process.env.HAYZEN_DEV_URL;

let mainWindow: BrowserWindow | null = null;
let serverInstance: HayzenServerInstance | null = null;

function getDataDir(): string {
  const dir = join(app.getPath("userData"), "hayzen-data");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function getBoundsPath(): string {
  return join(getDataDir(), "window-bounds.json");
}

function loadBounds(): WindowBounds {
  try {
    const raw = readFileSync(getBoundsPath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<WindowBounds>;
    return {
      width: Math.max(820, parsed.width ?? 1240),
      height: Math.max(600, parsed.height ?? 820),
      ...(typeof parsed.x === "number" ? { x: parsed.x } : {}),
      ...(typeof parsed.y === "number" ? { y: parsed.y } : {}),
      ...(typeof parsed.maximized === "boolean" ? { maximized: parsed.maximized } : {}),
    };
  } catch {
    return { width: 1240, height: 820 };
  }
}

function resolveWebDistDir(): string {
  // Packaged vs workspace layout
  const packaged = join(process.resourcesPath, "web-dist");
  if (existsSync(join(packaged, "index.html"))) return packaged;
  return resolve(currentDir, "../../web/dist");
}

function resolveIconPath(): string | undefined {
  const ext = process.platform === "win32" ? "icon.ico" : "icon.png";
  const candidates = [
    join(process.resourcesPath, ext),
    resolve(currentDir, "../resources", ext),
    resolve(currentDir, "../resources/icon.png"),
  ];
  return candidates.find((p) => existsSync(p));
}

function registerAppProtocol(): void {
  const webDist = resolveWebDistDir();
  protocol.handle("app", (request) => {
    const url = new URL(request.url);
    if (url.hostname !== "hayzen") {
      return new Response("Not Found", { status: 404 });
    }
    const reqPath = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    const safePath = normalize(join(webDist, reqPath));
    const resolvedPath = safePath.startsWith(webDist) && existsSync(safePath)
      ? safePath
      : join(webDist, "index.html"); // SPA fallback for client routes

    const ext = extname(resolvedPath).toLowerCase();
    const mime = MIME_BY_EXT[ext] ?? "application/octet-stream";
    return net.fetch(`file://${resolvedPath.replace(/\\/g, "/")}`).then((res) => {
      const headers: Record<string, string> = { "content-type": mime };
      if (ext === ".html") {
        headers["content-security-policy"] =
          "default-src 'self' app://hayzen; script-src 'self' app://hayzen; style-src 'self' 'unsafe-inline' app://hayzen; font-src 'self' app://hayzen; img-src 'self' data: blob: http://127.0.0.1:* app://hayzen; frame-src 'self' blob: http://127.0.0.1:*; object-src 'self' blob: http://127.0.0.1:*; connect-src ws://127.0.0.1:* http://127.0.0.1:*;";
      }
      return new Response(res.body, {
        status: 200,
        headers,
      });
    });
  });
}

async function createMainWindow(): Promise<BrowserWindow> {
  const bounds = loadBounds();
  const icon = resolveIconPath();

  const win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    ...(bounds.x !== undefined && bounds.y !== undefined ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 820,
    minHeight: 580,
    show: false,
    title: "Hayzen",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0c0c0e" : "#ffffff",
    ...titleBarOptions(nativeTheme.shouldUseDarkColors),
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: join(currentDir, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  if (bounds.maximized) win.maximize();

  // Persist bounds with 500ms debounce (exact t3code DesktopWindow pattern)
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleBoundsSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (win.isDestroyed()) return;
      const b = win.getNormalBounds();
      const next: WindowBounds = {
        width: b.width,
        height: b.height,
        x: b.x,
        y: b.y,
        maximized: win.isMaximized(),
      };
      try {
        writeFileSync(getBoundsPath(), JSON.stringify(next));
      } catch {
        // Non-fatal
      }
    }, 500);
  };

  win.on("resize", scheduleBoundsSave);
  win.on("move", scheduleBoundsSave);
  win.on("closed", () => {
    clearTimeout(saveTimer);
    mainWindow = null;
  });

  // Allow microphone dictation strictly for our own renderer origin; deny everything else.
  win.webContents.session.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const reqUrl = details.requestingUrl || "";
    const isTrustedOrigin =
      reqUrl.startsWith("app://hayzen/") ||
      reqUrl === "app://hayzen" ||
      (isDev && Boolean(devUrl) && reqUrl.startsWith(devUrl!));
    if (!isTrustedOrigin) {
      callback(false);
      return;
    }
    if (permission === "media") {
      const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes;
      const audioOnly = !mediaTypes || mediaTypes.every((t) => t === "audio");
      callback(audioOnly);
      return;
    }
    callback(false);
  });

  // Never allow untrusted navigation or popups inside the app renderer
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  win.webContents.on("console-message", (_evt, level, message) => {
    if (level >= 2) console.error(`[renderer:${level}] ${message}`);
  });

  win.once("ready-to-show", () => {
    const readyToShowMs = Math.round(performance.now() - bootStartMs);
    win.show();
    if (process.env.HAYZEN_BENCHMARK_EXIT === "1") {
      // Wait briefly for renderer WS bootstrap + first paint, then report total app metrics
      setTimeout(async () => {
        // Dev-only visual check: HAYZEN_CAPTURE_PNG=<file> [HAYZEN_CAPTURE_ROUTE=/settings]
        const capturePath = process.env.HAYZEN_CAPTURE_PNG;
        if (capturePath && !win.isDestroyed()) {
          const route = process.env.HAYZEN_CAPTURE_ROUTE;
          if (route) {
            await win.webContents.executeJavaScript(
              `location.hash = ${JSON.stringify(route)};`,
            );
            await new Promise((r) => setTimeout(r, 900));
          }
          const image = await win.webContents.capturePage();
          writeFileSync(capturePath, image.toPNG());
        }
        const mem = process.memoryUsage();
        const metrics = app.getAppMetrics();
        const totalWorkingSetMb =
          Math.round(
            (metrics.reduce((sum, p) => sum + (p.memory.workingSetSize ?? 0), 0) / 1024) * 10,
          ) / 10;
        console.log(
          JSON.stringify({
            event: "hayzen-ready",
            readyToShowMs,
            mainRssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
            mainHeapMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
            totalProcessCount: metrics.length,
            totalWorkingSetMb,
            processes: metrics.map((p) => ({
              type: p.type,
              mb: Math.round(((p.memory.workingSetSize ?? 0) / 1024) * 10) / 10,
            })),
          }),
        );
        app.quit();
      }, 1200);
    }
  });

  if (isDev && devUrl) {
    await win.loadURL(devUrl);
  } else {
    await win.loadURL("app://hayzen/");
  }

  return win;
}

// Single-instance lock (prevents duplicate SQLite writers or wasted RAM)
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    registerAppProtocol();
    // The renderer owns the title bar; macOS keeps its standard app menu for Cmd shortcuts.
    if (process.platform !== "darwin") Menu.setApplicationMenu(null);

    const dataDir = getDataDir();
    const workerCandidate = join(currentDir, "sqlite-worker.cjs");
    const workerScriptPath = existsSync(workerCandidate) ? workerCandidate : undefined;
    const secrets = createElectronSafeStorage(dataDir);
    const bridge = createElectronBrightspaceBridge(() => mainWindow);

    const lanEnabled = process.env.HAYZEN_ALLOW_LAN === "1" || existsSync(join(dataDir, "lan-pairing.enabled"));
    serverInstance = await createServer({
      ...(lanEnabled ? { host: "0.0.0.0" } : {}),
      dataDir,
      workerScriptPath,
      secrets,
      bridge,
      openExternal: (url) => shell.openExternal(url),
      allowedOrigins: [
        "app://hayzen",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
      ],
    });

    ipcMain.handle("hayzen:bootstrap", (): HayzenDesktopBootstrap => ({
      wsUrl: serverInstance!.wsUrl,
      token: serverInstance!.token,
      protocolVersion: PROTOCOL_VERSION,
      platform: process.platform,
    }));

    ipcMain.handle("hayzen:openBrightspace", async (_evt, universityId?: UniversityId) => {
      const settings = await serverInstance!.store.getSettings();
      await bridge.openSignInWindow(universityId ?? settings.universityId);
    });

    ipcMain.handle("hayzen:openExternal", async (_evt, rawUrl: string) => {
      if (typeof rawUrl === "string" && /^https?:\/\//i.test(rawUrl)) {
        await shell.openExternal(rawUrl);
      }
    });

    ipcMain.handle("hayzen:showDataFolder", async () => {
      await shell.openPath(dataDir);
    });

    ipcMain.handle("hayzen:setTitleBarTheme", (evt, dark: unknown) => {
      const win = BrowserWindow.fromWebContents(evt.sender);
      if (!win || win.isDestroyed() || typeof dark !== "boolean") return;
      win.setBackgroundColor(dark ? "#0c0c0e" : "#ffffff");
      if (process.platform !== "darwin") win.setTitleBarOverlay(titleBarOverlay(dark));
    });

    ipcMain.handle("hayzen:getMemoryUsage", () => {
      const mem = process.memoryUsage();
      return {
        rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
        heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
      };
    });

    mainWindow = await createMainWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createMainWindow().then((w) => {
          mainWindow = w;
        });
      }
    });
  });

  app.on("before-quit", () => {
    const srv = serverInstance;
    serverInstance = null;
    if (srv) {
      void srv.close();
    }
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
