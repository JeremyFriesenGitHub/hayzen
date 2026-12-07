/**
 * Desktop-hosted fullscreen iPad / tablet companion PWA (`GET /ipad` & `GET /ipad/manifest.json`).
 *
 * Works with ZERO Apple Developer account, ZERO Mac, and ZERO App Store friction:
 * scan the QR code on Hayzen Desktop -> opens in iPad Safari -> Share -> Add to Home Screen
 * -> fullscreen 120Hz Apple Pencil canvas + live WebSocket annotation sync + Follow-Me + FSRS flashcards.
 *
 * Self-contained by design (no CDN scripts) so it keeps working on an offline LAN:
 * - Pencil / Highlight / Eraser / Lasso → "Ask Desktop AI" tools, plus Undo for this session's strokes.
 * - Strokes drawn during a Wi-Fi drop are queued in `localStorage` and replayed on reconnect;
 *   the annotation stream re-subscribes with `sinceSeq` so ops missed while offline are caught up.
 * - Material and page changes are broadcast over `POST /cursors` so Desktop's "Follow iPad" tracks live.
 *
 * NOTE: this HTML lives inside a TS template literal — the inline script must not use backticks,
 * `${`, or backslash escapes.
 */

export const IPAD_MANIFEST_JSON = JSON.stringify(
  {
    name: "Hayzen iPad Companion",
    short_name: "Hayzen",
    start_url: "/ipad",
    display: "standalone",
    background_color: "#0c0c0e",
    theme_color: "#0c0c0e",
    orientation: "any",
  },
  null,
  2,
);

export const IPAD_PWA_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="Hayzen" />
  <meta name="theme-color" content="#0c0c0e" />
  <link rel="manifest" href="/ipad/manifest.json" />
  <title>Hayzen · iPad Companion</title>
  <style>
    :root {
      --bg: #0c0c0e; --card: #131317; --card2: #191920; --border: #26262f;
      --fg: #f4f4f6; --muted: #9898a6; --brand: #6366f1; --ok: #22c55e;
      --yellow: #eab308; --red: #ef4444; --blue: #3b82f6; --green: #22c55e; --purple: #a855f7;
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body { margin: 0; padding: 0; height: 100%; background: var(--bg); color: var(--fg); font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif; overscroll-behavior: none; }
    button, input, textarea, select { font: inherit; color: inherit; }
    .app { display: flex; flex-direction: column; height: 100dvh; padding-top: env(safe-area-inset-top); }
    .topbar { height: 48px; display: flex; align-items: center; gap: 8px; padding: 0 14px; border-bottom: 1px solid var(--border); background: #101014; flex: none; }
    .brand { font-weight: 700; font-size: 15px; letter-spacing: -0.02em; display: flex; align-items: center; gap: 8px; }
    .dot { width: 8px; height: 8px; border-radius: 99px; background: var(--muted); }
    .dot.live { background: var(--ok); box-shadow: 0 0 8px var(--ok); }
    .sync-chip { font-size: 11px; color: var(--yellow); border: 1px solid rgba(234,179,8,.35); border-radius: 999px; padding: 3px 9px; }
    .sync-chip[hidden] { display: none; }
    .pill { border: 1px solid var(--border); background: var(--card2); color: var(--fg); border-radius: 999px; padding: 5px 11px; font-size: 12px; font-weight: 500; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; }
    .pill.active { background: var(--brand); border-color: var(--brand); color: #fff; }
    .pill.ghost { background: transparent; border-color: transparent; color: var(--muted); }
    .pill:disabled { opacity: .4; cursor: default; }
    .spacer { flex: 1; }
    .main { flex: 1; min-height: 0; display: flex; position: relative; overflow: hidden; }
    .drawer { width: 270px; border-right: 1px solid var(--border); background: #101014; overflow-y: auto; padding: 10px; flex: none; }
    .drawer.hidden { display: none; }
    .drawer-head { position: sticky; top: -10px; margin: -10px -10px 8px; padding: 10px; background: #101014; border-bottom: 1px solid var(--border); display: flex; flex-direction: column; gap: 6px; z-index: 2; }
    .field { width: 100%; padding: 7px 10px; border-radius: 9px; border: 1px solid var(--border); background: var(--bg); font-size: 13px; }
    .seg { display: flex; background: var(--bg); border: 1px solid var(--border); border-radius: 9px; padding: 2px; gap: 2px; }
    .seg-btn { flex: 1; border: 0; background: transparent; color: var(--muted); border-radius: 7px; padding: 5px 8px; font-size: 11px; font-weight: 600; cursor: pointer; text-align: center; white-space: nowrap; }
    .seg-btn.active { background: var(--card2); color: var(--fg); box-shadow: 0 1px 2px rgba(0,0,0,.35); }
    .tree-course { margin-bottom: 6px; }
    .tree-course-btn { width: 100%; display: flex; align-items: center; gap: 6px; padding: 7px 8px; border-radius: 9px; border: 1px solid transparent; background: rgba(255,255,255,.025); color: var(--fg); font-size: 12px; font-weight: 700; letter-spacing: .01em; cursor: pointer; text-align: left; }
    .tree-course-btn:hover { background: var(--card2); border-color: var(--border); }
    .tree-course-body { padding: 4px 0 2px 4px; }
    .tree-folder { margin-bottom: 3px; }
    .tree-folder-btn { width: 100%; display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 8px; border: 1px solid transparent; background: transparent; color: var(--muted); font-size: 11px; font-weight: 600; cursor: pointer; text-align: left; }
    .tree-folder-btn:hover { background: var(--card2); color: var(--fg); }
    .tree-folder-body { padding: 2px 0 2px 8px; border-left: 1px solid var(--border); margin-left: 10px; }
    .tree-chev { width: 10px; flex: none; font-size: 10px; color: var(--muted); text-align: center; }
    .tree-lbl { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .tree-cnt { font-size: 10px; font-weight: 600; color: var(--muted); background: var(--card2); border: 1px solid var(--border); border-radius: 999px; padding: 1px 6px; flex: none; }
    .mat-item { width: 100%; text-align: left; background: transparent; border: 1px solid transparent; border-radius: 9px; padding: 7px 9px; margin-bottom: 3px; cursor: pointer; }
    .mat-item:hover, .mat-item.active { background: var(--card2); border-color: var(--border); }
    .mat-item.active { border-color: rgba(99,102,241,.55); }
    .mat-title { font-size: 12.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .mat-sub { font-size: 11px; color: var(--muted); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .stage { flex: 1; min-width: 0; position: relative; display: flex; flex-direction: column; overflow: hidden; background: #09090b; }
    .canvas-wrap { flex: 1; min-height: 0; overflow: auto; display: flex; justify-content: center; padding: 18px; position: relative; }
    .page-sheet { position: relative; width: min(860px, 100%); min-height: 920px; background: #121216; border: 1px solid var(--border); border-radius: 12px; padding: 28px 32px; box-shadow: 0 12px 40px rgba(0,0,0,.45); }
    .page-text { white-space: pre-wrap; line-height: 1.7; font-size: 15px; color: #e4e4ea; user-select: text; position: relative; z-index: 1; }
    .pdf-frame { width: 100%; height: 920px; border: 0; border-radius: 8px; background: #fff; }
    canvas.ink { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 5; touch-action: none; }
    canvas.ink.passthrough { pointer-events: none; }
    canvas.ink.eraser { cursor: cell; }
    canvas.ink.lasso { cursor: crosshair; }
    .toolbar { position: fixed; bottom: calc(16px + env(safe-area-inset-bottom)); left: 50%; transform: translateX(-50%); z-index: 30; display: flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 999px; background: rgba(20,20,26,.92); border: 1px solid var(--border); backdrop-filter: blur(14px); box-shadow: 0 10px 30px rgba(0,0,0,.5); max-width: calc(100vw - 16px); overflow-x: auto; }
    .sep { width: 1px; height: 18px; background: var(--border); flex: none; }
    .swatch { width: 22px; height: 22px; border-radius: 99px; border: 2px solid transparent; cursor: pointer; flex: none; }
    .swatch.active { border-color: #fff; transform: scale(1.12); }
    .lasso-panel { position: fixed; bottom: calc(76px + env(safe-area-inset-bottom)); left: 50%; transform: translateX(-50%); z-index: 31; width: min(440px, calc(100vw - 24px)); padding: 12px; border-radius: 14px; background: rgba(20,20,26,.96); border: 1px solid rgba(239,68,68,.45); box-shadow: 0 10px 30px rgba(0,0,0,.5); }
    .lasso-panel[hidden] { display: none; }
    .lasso-row { display: flex; gap: 6px; margin-top: 8px; }
    .toast { position: fixed; top: calc(60px + env(safe-area-inset-top)); left: 50%; transform: translateX(-50%); z-index: 40; padding: 8px 14px; border-radius: 999px; background: var(--card2); border: 1px solid var(--border); font-size: 12px; opacity: 0; transition: opacity .2s; pointer-events: none; }
    .toast.show { opacity: 1; }
    .margin-pane { width: 290px; border-left: 1px solid var(--border); background: #101014; overflow-y: auto; padding: 12px; flex: none; }
    .margin-pane.hidden { display: none; }
    .ann-card { border: 1px solid var(--border); background: var(--card); border-radius: 10px; padding: 9px 11px; margin-bottom: 8px; font-size: 12px; }
    .ann-card.ai { border-color: rgba(168,85,247,.45); background: rgba(168,85,247,.08); }
    .ann-card.ask { border-color: rgba(239,68,68,.45); background: rgba(239,68,68,.07); }
    .ann-card.jumpable { cursor: pointer; }
    .ann-card.jumpable:hover { border-color: var(--brand); background: var(--card2); }
    .ann-card.current-page { box-shadow: inset 2px 0 0 var(--brand); }
    .ann-page { margin-left: auto; font-size: 10px; font-weight: 600; color: var(--muted); background: var(--card2); border-radius: 99px; padding: 2px 6px; flex: none; }
    .ann-card.jumpable .ann-page { color: #a5b4fc; }
    .tag-bar { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 10px; }
    .tag-pill { border: 1px solid var(--border); background: var(--bg); color: var(--muted); border-radius: 999px; padding: 3px 8px; font-size: 11px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
    .tag-pill:hover { color: var(--fg); border-color: #3a3a48; }
    .tag-pill.active { background: var(--brand); border-color: var(--brand); color: #fff; }
    .tag-dot { width: 6px; height: 6px; border-radius: 99px; flex: none; }
    .tag-pill.active .tag-dot { box-shadow: 0 0 0 1px rgba(255,255,255,.7); }
    .tag { display: inline-flex; align-items: center; gap: 5px; font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; padding: 2px 6px; border-radius: 99px; background: var(--card2); color: var(--muted); }
    .pair-screen { max-width: 400px; margin: auto; padding: 28px; background: var(--card); border: 1px solid var(--border); border-radius: 16px; text-align: center; }
    .pair-screen input { width: 100%; margin: 12px 0; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg); font-family: ui-monospace, monospace; font-size: 16px; text-align: center; }
    .fc-box { max-width: 560px; margin: 32px auto; padding: 28px; background: var(--card); border: 1px solid var(--border); border-radius: 16px; text-align: center; }
    .fc-q { font-size: 19px; font-weight: 600; line-height: 1.45; }
    .fc-a { margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--border); color: #c7d2fe; font-size: 15px; line-height: 1.55; }
    .fc-btns { margin-top: 20px; display: flex; justify-content: center; gap: 8px; flex-wrap: wrap; }
    @media (max-width: 900px) { .drawer, .margin-pane { position: absolute; top: 0; bottom: 0; z-index: 25; } .drawer { left: 0; } .margin-pane { right: 0; } }
  </style>
</head>
<body>
  <div class="app">
    <header class="topbar">
      <button id="btnDrawer" class="pill" title="Materials">☰</button>
      <div class="brand"><span id="statusDot" class="dot"></span> Hayzen iPad</div>
      <span id="pageLabel" style="font-size:12px;color:var(--muted);margin-left:6px"></span>
      <span id="syncChip" class="sync-chip" hidden></span>
      <div class="spacer"></div>
      <button id="btnModeDocs" class="pill active">Notes &amp; PDFs</button>
      <button id="btnModeCards" class="pill">Flashcards</button>
      <button id="btnMargin" class="pill">Notes &amp; AI</button>
    </header>

    <div id="pairView" class="main" style="display:none;align-items:center;justify-content:center;padding:16px">
      <div class="pair-screen">
        <h2 style="margin:0 0 6px;font-size:18px">Connect to Hayzen Desktop</h2>
        <p style="margin:0;font-size:13px;color:var(--muted)">Scan the QR code from Desktop Settings → Devices, or enter the one-time pairing code below.</p>
        <input id="codeInput" placeholder="Pairing code" autocomplete="off" autocapitalize="none" />
        <button id="btnPair" class="pill active" style="width:100%;justify-content:center;padding:10px">Pair this iPad</button>
        <p id="pairErr" style="color:var(--red);font-size:12px;min-height:18px;margin-top:8px"></p>
        <p style="font-size:11px;color:var(--muted);margin-top:12px">Tip: Tap Safari's <b>Share → Add to Home Screen</b> for full-screen Apple Pencil mode.</p>
      </div>
    </div>

    <div id="workView" class="main" style="display:none">
      <aside id="drawer" class="drawer">
        <div class="drawer-head">
          <input id="matSearch" class="field" type="search" placeholder="Search materials…" autocomplete="off" />
          <select id="courseFilter" class="field"><option value="">All courses</option></select>
          <div class="seg" role="group" aria-label="Organize materials">
            <button id="btnOrgFolder" class="seg-btn active" type="button">By folder</button>
            <button id="btnOrgType" class="seg-btn" type="button">By type</button>
          </div>
        </div>
        <div id="matList"></div>
      </aside>
      <section class="stage">
        <div id="docArea" class="canvas-wrap">
          <div id="pageSheet" class="page-sheet">
            <div id="pageContent" class="page-text">Select a course material from the sidebar to start annotating.</div>
            <canvas id="inkCanvas" class="ink"></canvas>
          </div>
        </div>
        <div id="cardsArea" class="canvas-wrap" style="display:none"></div>
      </section>
      <aside id="marginPane" class="margin-pane">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
          <strong style="font-size:13px">Highlights &amp; AI Notes</strong>
          <label style="font-size:11px;color:var(--muted);display:flex;align-items:center;gap:4px">
            <input id="chkAi" type="checkbox" checked /> AI layer
          </label>
        </div>
        <div class="seg" style="margin-bottom:8px" role="group" aria-label="Notes scope">
          <button id="btnScopePage" class="seg-btn active" type="button">This page</button>
          <button id="btnScopeAll" class="seg-btn" type="button">All pages</button>
        </div>
        <div id="annTagBar" class="tag-bar" role="group" aria-label="Filter notes by tag">
          <button class="tag-pill active" data-filter="all" type="button">All</button>
          <button class="tag-pill" data-filter="key" type="button"><span class="tag-dot" style="background:var(--yellow)"></span>Key</button>
          <button class="tag-pill" data-filter="confused" type="button"><span class="tag-dot" style="background:var(--red)"></span>Confused</button>
          <button class="tag-pill" data-filter="exam" type="button"><span class="tag-dot" style="background:var(--blue)"></span>Exam</button>
          <button class="tag-pill" data-filter="formula" type="button"><span class="tag-dot" style="background:var(--green)"></span>Formula</button>
          <button class="tag-pill" data-filter="ai" type="button"><span class="tag-dot" style="background:var(--purple)"></span>AI</button>
        </div>
        <div style="display:flex;gap:6px;margin-bottom:10px">
          <input id="noteInput" placeholder="Add margin note…" style="flex:1;padding:6px 9px;border-radius:8px;border:1px solid var(--border);background:var(--bg);font-size:12px" />
          <button id="btnAddNote" class="pill active">+</button>
        </div>
        <div id="annList"></div>
      </aside>
    </div>

    <div id="lassoPanel" class="lasso-panel" hidden>
      <div style="font-size:13px;font-weight:600">Ask Desktop AI about this region</div>
      <div style="font-size:11px;color:var(--muted);margin-top:2px">Saved as a red “confused” highlight — it appears instantly in Desktop Side View for the AI.</div>
      <div class="lasso-row">
        <input id="lassoQuestion" class="field" placeholder="Optional question (e.g. why is this O(log n)?)" autocomplete="off" />
      </div>
      <div class="lasso-row" style="justify-content:flex-end">
        <button id="btnLassoCancel" class="pill ghost">Cancel</button>
        <button id="btnAskAi" class="pill active">Ask Desktop AI</button>
      </div>
    </div>

    <div id="toolbar" class="toolbar" style="display:none">
      <button id="toolScroll" class="pill">Scroll</button>
      <button id="toolPen" class="pill active">Pencil</button>
      <button id="toolHilite" class="pill">Highlight</button>
      <button id="toolEraser" class="pill" title="Tap or drag over ink to erase it">Eraser</button>
      <button id="toolLasso" class="pill" title="Circle a diagram or equation, then Ask Desktop AI">Lasso · Ask AI</button>
      <button id="btnUndo" class="pill" title="Undo your last stroke or highlight" disabled>Undo</button>
      <button id="btnPenOnly" class="pill" title="Ignore finger touches while drawing">Palm Reject: On</button>
      <span class="sep"></span>
      <button class="swatch active" data-color="#f4f4f6" data-tag="key" data-cname="yellow" style="background:#f4f4f6" title="White Ink"></button>
      <button class="swatch" data-color="#eab308" data-tag="key" data-cname="yellow" style="background:#eab308" title="Key (Yellow)"></button>
      <button class="swatch" data-color="#ef4444" data-tag="confused" data-cname="red" style="background:#ef4444" title="Confused / Ask AI (Red)"></button>
      <button class="swatch" data-color="#3b82f6" data-tag="exam" data-cname="blue" style="background:#3b82f6" title="Exam-likely (Blue)"></button>
      <button class="swatch" data-color="#22c55e" data-tag="formula" data-cname="green" style="background:#22c55e" title="Formula (Green)"></button>
      <span class="sep"></span>
      <button id="btnPrev" class="pill">‹</button>
      <button id="btnNext" class="pill">›</button>
    </div>
    <div id="toast" class="toast"></div>
  </div>

<script>
(() => {
  const TOKEN_KEY = "hayzen_ipad_device_token";
  const QUEUE_KEY = "hayzen_ipad_offline_queue";
  const MAX_QUEUE = 500;
  const RPC_TIMEOUT_MS = 15000;
  const CURSOR_HEARTBEAT_MS = 60000; // well inside the server's 2-minute cursor staleness window
  const ERASER_RADIUS_PX = 10;
  const COLOR_HEX = { yellow: "#eab308", red: "#ef4444", blue: "#3b82f6", green: "#22c55e", purple: "#a855f7" };

  // localStorage can throw (private mode, quota) — every access is guarded.
  const storage = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };

  let token = storage.get(TOKEN_KEY) || "";
  let ws = null, reqSeq = 1, reconnectDelay = 2000;
  const pending = new Map();
  let materials = [], courses = [], activeMat = null, currentPage = 1, annotations = [], flashcards = [];
  let tool = "pen", penOnly = true, inkColor = "#f4f4f6", tagName = "key", colorName = "yellow";
  let drawing = false, activePoints = [];
  let matQuery = "", courseFilterId = "", matOrgMode = "folder";
  const courseOpen = new Map();
  const folderOpen = new Map();
  let annTagFilter = "all", annScope = "page";
  // Sync bookkeeping: highest op seq seen (for sinceSeq catch-up) and the last seq applied per annotation.
  let lastSeq = 0;
  const annSeq = new Map();
  // Annotation ids (server or local_*) this iPad session created with Pencil / Highlight / Lasso, newest last.
  let undoStack = [];
  let queue = loadQueue();
  let flushing = false;
  let lassoBox = null;

  const $ = (id) => document.getElementById(id);
  const canvas = $("inkCanvas");
  const ctx = canvas.getContext("2d");

  function offlineError() {
    const e = new Error("Offline");
    e.offline = true;
    return e;
  }
  const isOnline = () => !!ws && ws.readyState === 1;

  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      if (!isOnline()) return reject(offlineError());
      const id = "r" + (reqSeq++);
      const timer = setTimeout(() => {
        if (pending.delete(id)) reject(offlineError());
      }, RPC_TIMEOUT_MS);
      pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      ws.send(JSON.stringify({ type: "request", id, method, params }));
    });
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  // ── Offline queue (localStorage) ──
  function loadQueue() {
    try {
      const q = JSON.parse(storage.get(QUEUE_KEY) || "[]");
      return Array.isArray(q) ? q.filter((x) => x && typeof x.method === "string" && x.params).slice(-MAX_QUEUE) : [];
    } catch (e) {
      return [];
    }
  }
  function saveQueue() {
    if (queue.length > 0) storage.set(QUEUE_KEY, JSON.stringify(queue));
    else storage.del(QUEUE_KEY);
    renderSync();
  }
  function enqueue(item) {
    queue.push(item);
    if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
    saveQueue();
  }
  function renderSync() {
    const chip = $("syncChip");
    if (queue.length === 0 && isOnline()) { chip.hidden = true; return; }
    chip.hidden = false;
    chip.textContent = isOnline() ? "Syncing " + queue.length + "…" : "Offline" + (queue.length ? " · " + queue.length + " queued" : "");
  }
  function pendingFor(materialId) {
    return queue
      .filter((q) => q.method === "annotations.upsert" && q.params.materialId === materialId)
      .map((q) => Object.assign({}, q.params, { id: q.localId, layer: "student", pending: true }));
  }

  async function flushQueue() {
    if (flushing || !isOnline()) return;
    flushing = true;
    try {
      while (queue.length > 0 && isOnline()) {
        const item = queue[0];
        let res = null;
        try {
          res = await rpc(item.method, item.params);
        } catch (e) {
          if (e && e.offline) break; // keep it; retried on the next reconnect
          // The server rejected it (e.g. the material was deleted) — drop it so the queue never wedges.
        }
        const stillQueued = queue.indexOf(item) >= 0;
        queue = queue.filter((q) => q !== item);
        saveQueue();
        if (item.localId) {
          annotations = annotations.filter((a) => a.id !== item.localId);
          if (res && res.annotation) {
            if (stillQueued) {
              undoStack = undoStack.map((id) => (id === item.localId ? res.annotation.id : id));
              noteOp(res.op);
            } else {
              // Undone while in flight — remove what just landed.
              rpc("annotations.delete", { id: res.annotation.id }).catch(() => {});
            }
          } else {
            undoStack = undoStack.filter((id) => id !== item.localId);
          }
        }
      }
    } finally {
      flushing = false;
      renderSync();
      renderUndo();
      renderInk();
      renderMargin();
    }
  }

  // ── WebSocket sync ──
  function subscribeAnnotations() {
    // After a reconnect, sinceSeq replays every op committed while this iPad was away.
    const params = lastSeq > 0 ? { sinceSeq: lastSeq } : {};
    ws.send(JSON.stringify({ type: "request", id: "sub_ann", method: "annotations.subscribe", params }));
  }

  function connectWs() {
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(proto + "//" + location.host + "/rpc?token=" + encodeURIComponent(token));
    ws = socket;
    socket.onopen = async () => {
      reconnectDelay = 2000;
      $("statusDot").classList.add("live");
      const catchUp = lastSeq > 0;
      const hadMaterial = !!activeMat;
      subscribeAnnotations();
      renderSync();
      try {
        await loadAll();
        // Without a seq to resume from, re-list instead of replaying the whole op log.
        if (!catchUp && hadMaterial) await refreshAnnotations();
        await flushQueue();
        broadcastCursor();
      } catch (e) {}
    };
    socket.onclose = (ev) => {
      if (ws !== socket) return;
      $("statusDot").classList.remove("live");
      for (const p of pending.values()) p.reject(offlineError());
      pending.clear();
      renderSync();
      if (ev.code === 4401) {
        storage.del(TOKEN_KEY);
        token = "";
        showPair("This iPad was revoked on Desktop. Pair again.");
        return;
      }
      setTimeout(() => token && connectWs(), reconnectDelay);
      reconnectDelay = Math.min(15000, reconnectDelay * 2);
    };
    socket.onmessage = (ev) => {
      let f;
      try { f = JSON.parse(ev.data); } catch (e) { return; }
      if (f.type === "response" && pending.has(f.id)) {
        const p = pending.get(f.id);
        pending.delete(f.id);
        f.ok ? p.resolve(f.result) : p.reject(new Error((f.error && f.error.message) || "RPC failed"));
      } else if (f.type === "event" && f.id === "sub_ann" && f.event) {
        applyOp(f.event);
      }
    };
  }

  /** Records an op's seq; returns false when it is stale (already applied for that annotation). */
  function noteOp(op) {
    if (!op || typeof op.seq !== "number") return false;
    if (op.seq > lastSeq) lastSeq = op.seq;
    if (op.seq <= (annSeq.get(op.annotationId) || 0)) return false;
    annSeq.set(op.annotationId, op.seq);
    if (op.opType === "delete") {
      undoStack = undoStack.filter((id) => id !== op.annotationId);
      renderUndo();
    }
    if (!activeMat || op.materialId !== activeMat.id) return true;
    if (op.opType === "delete") {
      annotations = annotations.filter((a) => a.id !== op.annotationId);
    } else if (op.annotation) {
      const idx = annotations.findIndex((a) => a.id === op.annotation.id);
      if (idx >= 0) annotations[idx] = op.annotation;
      else annotations.push(op.annotation);
    }
    return true;
  }

  function applyOp(op) {
    if (noteOp(op) && activeMat && op.materialId === activeMat.id) {
      renderInk();
      renderMargin();
    }
  }

  async function loadAll() {
    materials = await rpc("materials.list", {});
    try {
      const sem = await rpc("semester.get", {});
      courses = (sem && sem.courses) || [];
    } catch (e) {
      courses = [];
    }
    renderCourseFilter();
    if (!activeMat && materials.length > 0) {
      await openMaterial(materials[0], 1);
    } else {
      if (activeMat) {
        activeMat = materials.find((m) => m.id === activeMat.id) || activeMat;
        ensureActiveExpanded(activeMat);
      }
      renderDrawer();
    }
    flashcards = await rpc("flashcards.list", { dueOnly: false });
  }

  let annReqSeq = 0;
  async function refreshAnnotations() {
    if (!activeMat) return;
    const matId = activeMat.id;
    const seq = ++annReqSeq;
    let server = [];
    try {
      server = await rpc("annotations.list", { materialId: matId });
    } catch (e) {
      if (seq !== annReqSeq || !activeMat || activeMat.id !== matId) return;
      server = annotations.filter((a) => !a.pending);
    }
    if (seq !== annReqSeq || !activeMat || activeMat.id !== matId) return;
    annotations = server.concat(pendingFor(matId));
    renderInk();
    renderMargin();
  }

  // ── Materials drawer: deterministic organizer + 2-level collapsible tree ──
  const MATERIAL_CATEGORY_ORDER = ["syllabus", "lectures", "labs", "assignments", "exams", "other"];
  const MATERIAL_CATEGORY_LABEL = {
    syllabus: "Syllabus & Info",
    lectures: "Lectures & Slides",
    labs: "Labs & Tutorials",
    assignments: "Assignments & Projects",
    exams: "Exams & Review",
    other: "Other Files",
  };
  const NATURAL_TOKEN_RE = /[0-9]+|[^0-9]+/g;
  const DIGITS_RE = /^[0-9]+$/;
  const NON_ALNUM_RE = /[^A-Za-z0-9]/g;
  const CAT_SYLLABUS_RE = /(^|[^a-z0-9_])(?:syllabus|course *outline|outline|course *info|course *overview|formula *sheet|cheat *sheet|reference *sheet|schedule|calendar|welcome|start *here)(?=$|[^a-z0-9_])/;
  const CAT_EXAMS_RE = /(^|[^a-z0-9_])(?:midterm|mid-term|final *exam|exam|quiz|quizzes|test *[0-9]*|past *paper|practice *exam|exam *review|sample *exam)(?=$|[^a-z0-9_])/;
  const CAT_LABS_RE = /(^|[^a-z0-9_])(?:lab(?:oratory|s)?|tutorial|tut *[0-9]+|pas *[0-9]*|workshop|seminar|recitation|pre[- ]?lab)(?=$|[^a-z0-9_])/;
  const CAT_ASSIGNMENTS_RE = /(^|[^a-z0-9_])(?:assignment|assn|homework|hw *[0-9]+|problem *set|pset|project|report|rubric|deliverable|milestone|solution|marking *scheme)(?=$|[^a-z0-9_])/;
  const CAT_LECTURES_RE = /(^|[^a-z0-9_])(?:lecture|lec *[0-9]+|slide|slides|week *[0-9]+|chapter *[0-9]+|ch *[0-9]+|unit *[0-9]+|module *[0-9]+|topic *[0-9]+|class *notes|lecture *notes|handout)(?=$|[^a-z0-9_])/;
  const CAT_PPT_RE = /presentation|[.]pptx?$/i;
  const RANK_SYLLABUS_RE = /(^|[^a-z0-9_])(?:start *here|course *info|outline|syllabus|general)(?=$|[^a-z0-9_])/;
  const RANK_LECTURES_RE = /(^|[^a-z0-9_])(?:lecture|week|module|unit|chapter|slide|notes)(?=$|[^a-z0-9_])/;
  const RANK_IMPORTED_RE = /^imported$/i;

  function naturalCompare(a, b) {
    const ta = String(a || "").toLowerCase().match(NATURAL_TOKEN_RE) || [];
    const tb = String(b || "").toLowerCase().match(NATURAL_TOKEN_RE) || [];
    const len = Math.min(ta.length, tb.length);
    for (let i = 0; i < len; i++) {
      const pa = ta[i], pb = tb[i];
      if (pa === pb) continue;
      const na = DIGITS_RE.test(pa) ? Number(pa) : NaN;
      const nb = DIGITS_RE.test(pb) ? Number(pb) : NaN;
      if (!Number.isNaN(na) && !Number.isNaN(nb)) {
        if (na !== nb) return na - nb;
      } else {
        const cmp = pa.localeCompare(pb);
        if (cmp !== 0) return cmp;
      }
    }
    return ta.length - tb.length;
  }

  function classifyMaterialCategory(m) {
    const hay = ((m.modulePath || "") + " " + (m.title || "") + " " + (m.fileName || "")).toLowerCase();
    if (CAT_SYLLABUS_RE.test(hay)) return "syllabus";
    if (CAT_EXAMS_RE.test(hay)) return "exams";
    if (CAT_LABS_RE.test(hay)) return "labs";
    if (CAT_ASSIGNMENTS_RE.test(hay)) return "assignments";
    if (CAT_LECTURES_RE.test(hay) || CAT_PPT_RE.test((m.mimeType || "") + " " + (m.fileName || ""))) return "lectures";
    return "other";
  }

  function cleanModuleFolderLabel(modulePath, courseCode) {
    const raw = String(modulePath || "").trim();
    if (!raw) return "General";
    const parts = raw.split("/").map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) return "General";
    let top = parts[0];
    if (courseCode) {
      const compact = courseCode.replace(NON_ALNUM_RE, "").toUpperCase();
      const topCompact = top.replace(NON_ALNUM_RE, "").toUpperCase();
      if (parts.length > 1 && compact && topCompact.indexOf(compact) === 0) {
        top = parts[1];
      }
    }
    return top;
  }

  function folderSortRank(label, category) {
    const lower = String(label || "").toLowerCase();
    if (category === "syllabus" || RANK_SYLLABUS_RE.test(lower)) return 0;
    if (RANK_LECTURES_RE.test(lower) || category === "lectures") return 1;
    if (category === "labs") return 2;
    if (category === "assignments") return 3;
    if (category === "exams") return 4;
    if (RANK_IMPORTED_RE.test(lower)) return 6;
    return 5;
  }

  function organizeCourseMaterials(items, mode, courseCode) {
    if (!items || items.length === 0) return [];
    if (mode === "category") {
      const buckets = new Map();
      for (const item of items) {
        const cat = classifyMaterialCategory(item);
        const list = buckets.get(cat) || [];
        list.push(item);
        buckets.set(cat, list);
      }
      const out = [];
      for (const cat of MATERIAL_CATEGORY_ORDER) {
        const list = buckets.get(cat);
        if (!list || list.length === 0) continue;
        list.sort((a, b) => naturalCompare(a.title || a.fileName, b.title || b.fileName));
        out.push({ id: "cat:" + cat, label: MATERIAL_CATEGORY_LABEL[cat], category: cat, items: list });
      }
      return out;
    }

    const byFolder = new Map();
    for (const item of items) {
      const label = cleanModuleFolderLabel(item.modulePath, courseCode);
      const key = label.toLowerCase();
      const existing = byFolder.get(key);
      if (existing) existing.items.push(item);
      else byFolder.set(key, { label, items: [item] });
    }

    if (byFolder.size === 1 && items.length >= 4) {
      const onlyKey = Array.from(byFolder.keys())[0];
      if (onlyKey === "general" || onlyKey === "imported") {
        const byCat = organizeCourseMaterials(items, "category", courseCode);
        if (byCat.length > 1) return byCat;
      }
    }

    const groups = [];
    for (const [key, entry] of byFolder.entries()) {
      entry.items.sort((a, b) => naturalCompare(a.title || a.fileName, b.title || b.fileName));
      const catCounts = new Map();
      for (const item of entry.items) {
        const c = classifyMaterialCategory(item);
        catCounts.set(c, (catCounts.get(c) || 0) + 1);
      }
      let dominant = classifyMaterialCategory({ title: entry.label, fileName: "", modulePath: entry.label });
      if (dominant === "other") {
        let bestCount = 0;
        for (const [c, n] of catCounts.entries()) {
          if (n > bestCount) { bestCount = n; dominant = c; }
        }
      }
      groups.push({ id: "folder:" + key, label: entry.label, category: dominant, items: entry.items });
    }

    groups.sort((a, b) => {
      const rankDiff = folderSortRank(a.label, a.category) - folderSortRank(b.label, b.category);
      if (rankDiff !== 0) return rankDiff;
      return naturalCompare(a.label, b.label);
    });
    return groups;
  }

  function courseLabel(courseId) {
    const c = courses.find((x) => x.id === courseId);
    return c ? c.code : "";
  }

  function courseGroupKey(courseId) {
    return courseId || "__general__";
  }

  function ensureActiveExpanded(mat) {
    if (!mat) return;
    const cKey = courseGroupKey(mat.courseId);
    courseOpen.set(cKey, true);
    const sameCourse = materials.filter((x) => courseGroupKey(x.courseId) === cKey);
    const groups = organizeCourseMaterials(sameCourse, matOrgMode, courseLabel(mat.courseId));
    for (const g of groups) {
      if (g.items.some((x) => x.id === mat.id)) {
        folderOpen.set(cKey + "::" + g.id, true);
        break;
      }
    }
  }

  function renderCourseFilter() {
    const sel = $("courseFilter");
    const ids = [];
    for (const m of materials) if (m.courseId && ids.indexOf(m.courseId) < 0) ids.push(m.courseId);
    ids.sort((a, b) => naturalCompare(courseLabel(a) || a, courseLabel(b) || b));
    if (courseFilterId && ids.indexOf(courseFilterId) < 0) courseFilterId = "";
    sel.innerHTML = "";
    const all = document.createElement("option");
    all.value = ""; all.textContent = "All courses";
    sel.appendChild(all);
    for (const id of ids) {
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = courseLabel(id) || id;
      sel.appendChild(opt);
    }
    sel.value = courseFilterId;
    sel.style.display = ids.length > 1 ? "" : "none";
  }

  function materialMatches(m) {
    if (courseFilterId && m.courseId !== courseFilterId) return false;
    if (!matQuery) return true;
    const catLbl = MATERIAL_CATEGORY_LABEL[classifyMaterialCategory(m)] || "";
    const hay = [m.title, m.fileName, m.modulePath, courseLabel(m.courseId), catLbl].join(" ").toLowerCase();
    return matQuery.split(" ").filter(Boolean).every((word) => hay.indexOf(word) >= 0);
  }

  function materialSubLabel(m, code) {
    const pages = (m.pageCount || 1) + "p";
    if (matOrgMode === "category") {
      const folder = cleanModuleFolderLabel(m.modulePath, code);
      return (folder && folder !== "General" ? folder + " · " : "") + pages;
    }
    const raw = String(m.modulePath || "").trim();
    if (raw) {
      const parts = raw.split("/").map((p) => p.trim()).filter(Boolean);
      const top = cleanModuleFolderLabel(m.modulePath, code);
      const topIdx = parts.indexOf(top);
      const rest = topIdx >= 0 ? parts.slice(topIdx + 1).join(" / ") : "";
      if (rest) return rest + " · " + pages;
    }
    return pages;
  }

  function renderDrawer() {
    const el = $("matList");
    el.innerHTML = "";
    const shown = materials.filter(materialMatches);
    const head = document.createElement("div");
    head.style.cssText = "font-size:11px;font-weight:600;text-transform:uppercase;color:var(--muted);padding:4px 8px 8px";
    head.textContent = "Course Materials" + (shown.length !== materials.length ? " · " + shown.length + "/" + materials.length : " · " + shown.length);
    el.appendChild(head);
    if (shown.length === 0) {
      const empty = document.createElement("p");
      empty.style.cssText = "font-size:12px;color:var(--muted);padding:0 8px";
      empty.textContent = materials.length ? "No materials match." : "No materials yet — import or sync them on Desktop.";
      el.appendChild(empty);
      return;
    }

    const byCourse = new Map();
    for (const m of shown) {
      const key = courseGroupKey(m.courseId);
      const entry = byCourse.get(key);
      if (entry) entry.items.push(m);
      else byCourse.set(key, { key, courseId: m.courseId || "", label: courseLabel(m.courseId) || (m.courseId ? m.courseId : "General Files"), items: [m] });
    }
    const courseGroups = Array.from(byCourse.values()).sort((a, b) => {
      if (a.key === "__general__" && b.key !== "__general__") return 1;
      if (b.key === "__general__" && a.key !== "__general__") return -1;
      return naturalCompare(a.label, b.label);
    });

    const isFiltering = !!matQuery;
    const singleCourse = !!courseFilterId || courseGroups.length === 1;

    courseGroups.forEach((cg, cIdx) => {
      const hasActiveCourse = !!activeMat && cg.items.some((m) => m.id === activeMat.id);
      const isCourseExpanded = isFiltering
        ? true
        : (courseOpen.has(cg.key) ? courseOpen.get(cg.key) : (singleCourse || cIdx < 2 || hasActiveCourse));

      const cWrap = document.createElement("div");
      cWrap.className = "tree-course";

      const cBtn = document.createElement("button");
      cBtn.type = "button";
      cBtn.className = "tree-course-btn";
      cBtn.setAttribute("aria-expanded", String(!!isCourseExpanded));
      cBtn.innerHTML = '<span class="tree-chev"></span><span class="tree-lbl"></span><span class="tree-cnt"></span>';
      cBtn.querySelector(".tree-chev").textContent = isCourseExpanded ? "▾" : "▸";
      cBtn.querySelector(".tree-lbl").textContent = cg.label;
      cBtn.querySelector(".tree-cnt").textContent = String(cg.items.length);
      cBtn.onclick = () => {
        courseOpen.set(cg.key, !isCourseExpanded);
        renderDrawer();
      };
      cWrap.appendChild(cBtn);

      if (isCourseExpanded) {
        const cBody = document.createElement("div");
        cBody.className = "tree-course-body";
        const code = courseLabel(cg.courseId);
        const subGroups = organizeCourseMaterials(cg.items, matOrgMode, code);

        subGroups.forEach((sg, fIdx) => {
          const fKey = cg.key + "::" + sg.id;
          const hasActiveFolder = !!activeMat && sg.items.some((m) => m.id === activeMat.id);
          const isFolderExpanded = isFiltering
            ? true
            : (folderOpen.has(fKey) ? folderOpen.get(fKey) : (hasActiveFolder || subGroups.length === 1 || fIdx === 0));

          const fWrap = document.createElement("div");
          fWrap.className = "tree-folder";

          const fBtn = document.createElement("button");
          fBtn.type = "button";
          fBtn.className = "tree-folder-btn";
          fBtn.setAttribute("aria-expanded", String(!!isFolderExpanded));
          fBtn.innerHTML = '<span class="tree-chev"></span><span class="tree-lbl"></span><span class="tree-cnt"></span>';
          fBtn.querySelector(".tree-chev").textContent = isFolderExpanded ? "▾" : "▸";
          fBtn.querySelector(".tree-lbl").textContent = sg.label;
          fBtn.querySelector(".tree-cnt").textContent = String(sg.items.length);
          fBtn.onclick = () => {
            folderOpen.set(fKey, !isFolderExpanded);
            renderDrawer();
          };
          fWrap.appendChild(fBtn);

          if (isFolderExpanded) {
            const fBody = document.createElement("div");
            fBody.className = "tree-folder-body";
            for (const m of sg.items) {
              const btn = document.createElement("button");
              btn.type = "button";
              btn.className = "mat-item" + (activeMat && activeMat.id === m.id ? " active" : "");
              btn.innerHTML = '<div class="mat-title"></div><div class="mat-sub"></div>';
              btn.querySelector(".mat-title").textContent = m.title || m.fileName;
              btn.querySelector(".mat-sub").textContent = materialSubLabel(m, code);
              btn.onclick = () => openMaterial(m, 1);
              fBody.appendChild(btn);
            }
            fWrap.appendChild(fBody);
          }
          cBody.appendChild(fWrap);
        });
        cWrap.appendChild(cBody);
      }
      el.appendChild(cWrap);
    });
  }

  // ── Follow-Me: broadcast this device's cursor (material + page) to Desktop ──
  let cursorTimer = null;
  function broadcastCursor() {
    if (!activeMat || !token) return;
    const materialId = activeMat.id, pageNumber = currentPage;
    clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => {
      fetch("/cursors", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + token },
        body: JSON.stringify({ materialId, pageNumber }),
      }).catch(() => {});
    }, 120);
  }
  setInterval(() => { if (isOnline() && !document.hidden) broadcastCursor(); }, CURSOR_HEARTBEAT_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) broadcastCursor(); });

  let openMatSeq = 0;
  async function openMaterial(m, page) {
    const seq = ++openMatSeq;
    const switchedMat = !activeMat || activeMat.id !== m.id;
    activeMat = m;
    currentPage = Math.max(1, m.pageCount ? Math.min(page, m.pageCount) : page);
    hideLasso();
    if (switchedMat) ensureActiveExpanded(m);
    renderDrawer();
    $("pageLabel").textContent = m.title + " · p." + currentPage + "/" + (m.pageCount || 1);
    broadcastCursor();

    const box = $("pageContent");
    if (m.mimeType === "application/pdf" && m.sha256) {
      box.innerHTML = "";
      const iframe = document.createElement("iframe");
      iframe.className = "pdf-frame";
      iframe.referrerPolicy = "no-referrer";
      iframe.src = "/files/" + encodeURIComponent(m.sha256) + "?token=" + encodeURIComponent(token) + "#page=" + currentPage;
      box.appendChild(iframe);
    } else {
      try {
        const pages = await rpc("materials.readPages", { materialId: m.id, startPage: currentPage, endPage: currentPage });
        if (seq !== openMatSeq) return;
        box.textContent = (pages[0] && pages[0].textContent) || "(No extracted text for this page yet)";
      } catch (e) {
        if (seq !== openMatSeq) return;
        box.textContent = "(Offline — page text loads when Desktop is reachable. Your ink still saves.)";
      }
    }

    if (seq !== openMatSeq) return;
    await refreshAnnotations();
    if (seq !== openMatSeq) return;
    resizeCanvas();
  }

  function resizeCanvas() {
    const rect = $("pageSheet").getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderInk();
  }

  // ── Rendering ──
  function drawStroke(s, w, h) {
    if (!s.points || s.points.length < 2) return;
    ctx.save();
    ctx.strokeStyle = s.color || "#f4f4f6";
    ctx.lineWidth = Math.max(1.5, (s.width || 0.003) * w);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(s.points[0][0] * w, s.points[0][1] * h);
    for (let i = 1; i < s.points.length - 1; i++) {
      const mx = ((s.points[i][0] + s.points[i + 1][0]) / 2) * w;
      const my = ((s.points[i][1] + s.points[i + 1][1]) / 2) * h;
      ctx.quadraticCurveTo(s.points[i][0] * w, s.points[i][1] * h, mx, my);
    }
    const last = s.points[s.points.length - 1];
    ctx.lineTo(last[0] * w, last[1] * h);
    ctx.stroke();
    ctx.restore();
  }

  function drawRect(r, color, w, h, dashed) {
    ctx.save();
    ctx.fillStyle = hexAlpha(color, 0.14);
    ctx.strokeStyle = hexAlpha(color, 0.85);
    ctx.lineWidth = 1.5;
    if (dashed) ctx.setLineDash([6, 4]);
    ctx.fillRect(r.x * w, r.y * h, r.w * w, r.h * h);
    ctx.strokeRect(r.x * w, r.y * h, r.w * w, r.h * h);
    ctx.restore();
  }

  function renderInk() {
    const rect = $("pageSheet").getBoundingClientRect();
    const w = rect.width, h = rect.height;
    ctx.clearRect(0, 0, w, h);
    const pageAnns = annotations.filter((a) => a.pageNumber === currentPage);
    for (const a of pageAnns) {
      for (const r of a.rects || []) drawRect(r, COLOR_HEX[a.color] || COLOR_HEX.yellow, w, h, !!a.pending);
      for (const s of a.strokes || []) drawStroke(s, w, h);
    }
    if (lassoBox) drawRect(lassoBox, COLOR_HEX.red, w, h, true);
    if (!drawing || activePoints.length === 0) return;
    if (tool === "eraser") {
      const p = activePoints[activePoints.length - 1];
      ctx.save();
      ctx.strokeStyle = "rgba(244,244,246,.8)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(p[0] * w, p[1] * h, ERASER_RADIUS_PX, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else if (tool === "lasso" && activePoints.length > 1) {
      ctx.save();
      ctx.strokeStyle = COLOR_HEX.red;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(activePoints[0][0] * w, activePoints[0][1] * h);
      for (const p of activePoints) ctx.lineTo(p[0] * w, p[1] * h);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    } else if (activePoints.length > 1) {
      drawStroke(currentStrokeStyle(activePoints), w, h);
    }
  }

  function currentStrokeStyle(points) {
    return {
      color: tool === "hilite" ? hexAlpha(inkColor, 0.32) : inkColor,
      width: tool === "hilite" ? 0.018 : 0.0035,
      points,
    };
  }

  function hexAlpha(hex, a) {
    const c = hex.replace("#", "");
    const r = parseInt(c.slice(0, 2), 16), g = parseInt(c.slice(2, 4), 16), b = parseInt(c.slice(4, 6), 16);
    return "rgba(" + r + "," + g + "," + b + "," + a + ")";
  }

  const round4 = (n) => Math.round(Math.max(0, Math.min(1, n)) * 10000) / 10000;

  function simplify(pts) {
    if (pts.length <= 2) return pts.map(([x, y]) => [round4(x), round4(y)]);
    const out = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const prev = out[out.length - 1];
      if (Math.hypot(pts[i][0] - prev[0], pts[i][1] - prev[1]) >= 0.0025) out.push(pts[i]);
    }
    out.push(pts[pts.length - 1]);
    return out.map(([x, y]) => [round4(x), round4(y)]);
  }

  function toNorm(ev) {
    const r = canvas.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height))];
  }

  // ── Create / delete (online, or queued offline) ──
  function isUndoable(params) {
    return params.kind === "ink" || params.kind === "highlight";
  }

  async function createAnnotation(params) {
    const localId = "local_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const local = Object.assign({}, params, { id: localId, layer: "student", pending: true });
    annotations.push(local);
    if (isUndoable(params)) undoStack.push(localId);
    renderInk();
    renderMargin();
    renderUndo();
    if (isOnline()) {
      try {
        const res = await rpc("annotations.upsert", params);
        annotations = annotations.filter((a) => a.id !== localId);
        if (local.cancelled) {
          // Undone or erased before the server answered — remove what just landed.
          rpc("annotations.delete", { id: res.annotation.id }).catch(() => {});
        } else {
          undoStack = undoStack.map((id) => (id === localId ? res.annotation.id : id));
          noteOp(res.op);
        }
        renderInk();
        renderMargin();
        renderUndo();
        return res.annotation;
      } catch (e) {
        if (!e || !e.offline) {
          annotations = annotations.filter((a) => a.id !== localId);
          undoStack = undoStack.filter((id) => id !== localId);
          renderInk();
          renderMargin();
          renderUndo();
          toast("Desktop rejected that annotation: " + ((e && e.message) || "error"));
          return null;
        }
      }
    }
    if (local.cancelled) return null;
    enqueue({ localId, method: "annotations.upsert", params });
    return local;
  }

  async function removeAnnotation(id) {
    const target = annotations.find((a) => a.id === id);
    if (target) target.cancelled = true;
    undoStack = undoStack.filter((x) => x !== id);
    annotations = annotations.filter((a) => a.id !== id);
    renderInk();
    renderMargin();
    renderUndo();
    if (id.indexOf("local_") === 0) {
      queue = queue.filter((q) => q.localId !== id);
      saveQueue();
      return;
    }
    if (isOnline()) {
      try {
        const res = await rpc("annotations.delete", { id });
        if (res && res.op) noteOp(res.op);
        return;
      } catch (e) {
        if (!e || !e.offline) return;
      }
    }
    enqueue({ method: "annotations.delete", params: { id } });
  }

  function renderUndo() {
    $("btnUndo").disabled = undoStack.length === 0;
  }

  function undoLast() {
    const id = undoStack.pop();
    if (id) removeAnnotation(id);
  }

  // ── Eraser: delete any ink/highlight stroke the eraser touches on this page ──
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function strokeHit(s, px, py, w, h) {
    const pts = s.points || [];
    const reach = ERASER_RADIUS_PX + Math.max(1.5, (s.width || 0.003) * w) / 2;
    if (pts.length === 1) return Math.hypot(px - pts[0][0] * w, py - pts[0][1] * h) <= reach;
    for (let i = 0; i < pts.length - 1; i++) {
      if (segDist(px, py, pts[i][0] * w, pts[i][1] * h, pts[i + 1][0] * w, pts[i + 1][1] * h) <= reach) return true;
    }
    return false;
  }

  function eraseAt(p) {
    const rect = $("pageSheet").getBoundingClientRect();
    const px = p[0] * rect.width, py = p[1] * rect.height;
    const hits = annotations.filter(
      (a) => a.pageNumber === currentPage && a.layer !== "ai" && (a.strokes || []).some((s) => strokeHit(s, px, py, rect.width, rect.height)),
    );
    for (const a of hits) removeAnnotation(a.id);
  }

  // ── Lasso → Ask Desktop AI ──
  function lassoBounds(pts) {
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (const p of pts) {
      x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]);
      x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
    }
    const x = round4(x0), y = round4(y0);
    return { x, y, w: round4(Math.min(1 - x, x1 - x0)), h: round4(Math.min(1 - y, y1 - y0)) };
  }

  function showLasso(box) {
    lassoBox = box;
    $("lassoQuestion").value = "";
    $("lassoPanel").hidden = false;
    renderInk();
  }

  function hideLasso() {
    lassoBox = null;
    $("lassoPanel").hidden = true;
    renderInk();
  }

  async function askDesktopAi() {
    if (!lassoBox || !activeMat) return;
    const question = $("lassoQuestion").value.trim();
    const comment = "Ask AI (iPad lasso): " + (question || "Explain the circled region on page " + currentPage + ".");
    const params = {
      materialId: activeMat.id,
      pageNumber: currentPage,
      kind: "highlight",
      tag: "confused",
      color: "red",
      rects: [lassoBox],
      comment: comment.slice(0, 8000),
    };
    if (activeMat.courseId) params.courseId = activeMat.courseId;
    hideLasso();
    const created = await createAnnotation(params);
    if (created) toast(created.pending ? "Saved offline — sends to Desktop AI on reconnect" : "Sent to Desktop AI");
  }

  // ── Pointer input ──
  canvas.addEventListener("pointerdown", (ev) => {
    if (!activeMat || tool === "scroll") return;
    if (penOnly && ev.pointerType === "touch") return; // Palm rejection for Apple Pencil
    ev.preventDefault();
    canvas.setPointerCapture(ev.pointerId);
    drawing = true;
    activePoints = [toNorm(ev)];
    if (tool === "lasso") hideLasso();
    if (tool === "eraser") eraseAt(activePoints[0]);
    renderInk();
  });

  canvas.addEventListener("pointermove", (ev) => {
    if (!drawing) return;
    ev.preventDefault();
    const batch = typeof ev.getCoalescedEvents === "function" ? ev.getCoalescedEvents() : [ev];
    for (const e of batch.length ? batch : [ev]) {
      const p = toNorm(e);
      if (tool === "eraser") {
        activePoints = [p];
        eraseAt(p);
      } else {
        activePoints.push(p);
      }
    }
    renderInk();
  });

  function finishGesture(cancelled) {
    if (!drawing) return;
    drawing = false;
    const pts = activePoints;
    activePoints = [];
    if (cancelled || !activeMat || tool === "eraser") return renderInk();
    if (tool === "lasso") {
      const box = lassoBounds(pts);
      if (pts.length < 3 || box.w < 0.01 || box.h < 0.01) return renderInk();
      return showLasso(box);
    }
    const simplified = simplify(pts);
    if (simplified.length < 2) return renderInk();
    const params = {
      materialId: activeMat.id,
      pageNumber: currentPage,
      kind: tool === "hilite" ? "highlight" : "ink",
      color: colorName,
      tag: tagName,
      strokes: [currentStrokeStyle(simplified)],
    };
    if (activeMat.courseId) params.courseId = activeMat.courseId;
    createAnnotation(params);
  }
  canvas.addEventListener("pointerup", () => finishGesture(false));
  canvas.addEventListener("pointercancel", () => finishGesture(true));

  const TAG_FILTER_LABELS = { all: "All", key: "Key", confused: "Confused", exam: "Exam", formula: "Formula", ai: "AI" };

  function isMarginAnnotation(a) {
    return !!(a.quote || a.comment || a.ocrText || a.kind === "ai_note" || a.kind === "note");
  }

  function matchesTagFilter(a, filter) {
    if (filter === "all") return true;
    if (filter === "ai") return a.layer === "ai" || a.kind === "ai_note";
    return a.tag === filter;
  }

  function renderMargin() {
    const showAi = $("chkAi").checked;
    const baseVisible = annotations.filter((a) => isMarginAnnotation(a) && (showAi || a.layer !== "ai"));
    const pageTotal = baseVisible.filter((a) => a.pageNumber === currentPage).length;
    const allTotal = baseVisible.length;
    $("btnScopePage").textContent = "This page" + (pageTotal ? " (" + pageTotal + ")" : "");
    $("btnScopeAll").textContent = "All pages" + (allTotal ? " (" + allTotal + ")" : "");
    $("btnScopePage").classList.toggle("active", annScope === "page");
    $("btnScopeAll").classList.toggle("active", annScope === "all");

    const scoped = annScope === "all" ? baseVisible : baseVisible.filter((a) => a.pageNumber === currentPage);
    document.querySelectorAll("#annTagBar .tag-pill").forEach((pill) => {
      const f = pill.dataset.filter;
      pill.classList.toggle("active", f === annTagFilter);
      const count = scoped.filter((a) => matchesTagFilter(a, f)).length;
      const dot = pill.querySelector(".tag-dot");
      const label = TAG_FILTER_LABELS[f] || f;
      pill.textContent = "";
      if (dot) pill.appendChild(dot);
      pill.appendChild(document.createTextNode(label + (f !== "all" && count > 0 ? " " + count : "")));
    });

    const list = $("annList");
    list.innerHTML = "";
    const filtered = scoped.filter((a) => matchesTagFilter(a, annTagFilter));
    if (annScope === "all") {
      filtered.sort((a, b) => (a.pageNumber || 1) - (b.pageNumber || 1));
    }
    if (filtered.length === 0) {
      const empty = document.createElement("p");
      empty.style.cssText = "font-size:12px;color:var(--muted)";
      if (annTagFilter !== "all") {
        empty.textContent = "No " + (TAG_FILTER_LABELS[annTagFilter] || annTagFilter) + " notes " + (annScope === "page" ? "on this page." : "in this document.");
      } else if (annScope === "all") {
        empty.textContent = "No notes in this document yet. Highlight, write with Apple Pencil, lasso a region to Ask Desktop AI, or add a note above.";
      } else {
        empty.textContent = "No text notes on this page yet. Highlight, write with Apple Pencil, lasso a region to Ask Desktop AI, or add a note above.";
      }
      list.appendChild(empty);
      return;
    }
    for (const a of filtered) {
      const div = document.createElement("div");
      const isAsk = a.tag === "confused" && (a.rects || []).length > 0;
      const otherPage = annScope === "all" && a.pageNumber !== currentPage;
      const onCurrent = annScope === "all" && a.pageNumber === currentPage;
      div.className = "ann-card" + (a.layer === "ai" ? " ai" : isAsk ? " ask" : "") + (otherPage ? " jumpable" : "") + (onCurrent ? " current-page" : "");
      div.innerHTML = '<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><span class="tag"><span class="tag-dot"></span><span class="tag-txt"></span></span><span class="ann-page"></span></div><div class="q"></div><div class="c" style="margin-top:4px;color:var(--muted)"></div>';
      const dotColor = a.layer === "ai" ? COLOR_HEX.purple : (COLOR_HEX[a.color] || COLOR_HEX.yellow);
      div.querySelector(".tag-dot").style.background = dotColor;
      div.querySelector(".tag-txt").textContent = (a.layer === "ai" ? "AI · " : "") + (a.tag || "note") + (a.pending ? " · queued" : "");
      const pgBadge = div.querySelector(".ann-page");
      if (annScope === "all") {
        pgBadge.textContent = (otherPage ? "p." + a.pageNumber + " ↗" : "p." + a.pageNumber);
      } else {
        pgBadge.style.display = "none";
      }
      div.querySelector(".q").textContent = a.quote || a.ocrText || "";
      div.querySelector(".c").textContent = a.comment || "";
      if (otherPage) {
        div.title = "Jump to page " + a.pageNumber;
        div.onclick = () => activeMat && openMaterial(activeMat, a.pageNumber);
      }
      list.appendChild(div);
    }
  }

  let cardIdx = 0, flipped = false;
  function renderCards() {
    const area = $("cardsArea");
    const due = flashcards.filter((c) => Date.parse(c.dueAt) <= Date.now());
    const deck = due.length > 0 ? due : flashcards;
    if (deck.length === 0) {
      area.innerHTML = '<div class="fc-box"><div class="fc-q">No flashcards yet</div><p style="color:var(--muted)">Ask Hayzen on Desktop to generate flashcards from your notes.</p></div>';
      return;
    }
    const card = deck[cardIdx % deck.length];
    area.innerHTML = '<div class="fc-box"><div style="font-size:11px;color:var(--muted);margin-bottom:10px">' + due.length + ' due · ' + deck.length + ' total</div><div class="fc-q"></div><div class="fc-a" style="display:' + (flipped ? "block" : "none") + '"></div><div class="fc-btns"></div></div>';
    area.querySelector(".fc-q").textContent = card.front;
    area.querySelector(".fc-a").textContent = card.back;
    const btns = area.querySelector(".fc-btns");
    if (!flipped) {
      const b = document.createElement("button");
      b.className = "pill active"; b.textContent = "Show Answer";
      b.onclick = () => { flipped = true; renderCards(); };
      btns.appendChild(b);
    } else {
      let reviewing = false;
      for (const [r, lbl] of [[1, "Again"], [2, "Hard"], [3, "Good"], [4, "Easy"]]) {
        const b = document.createElement("button");
        b.className = r === 3 ? "pill active" : "pill";
        b.textContent = lbl;
        b.onclick = async () => {
          if (reviewing) return;
          reviewing = true;
          btns.querySelectorAll("button").forEach((el) => { el.disabled = true; });
          try {
            await rpc("flashcards.review", { id: card.id, rating: r });
            flipped = false; cardIdx++;
            flashcards = await rpc("flashcards.list", { dueOnly: false });
            renderCards();
          } catch (e) {
            reviewing = false;
            btns.querySelectorAll("button").forEach((el) => { el.disabled = false; });
            toast("Reconnect to Desktop to save reviews.");
          }
        };
        btns.appendChild(b);
      }
    }
  }

  // ── Controls ──
  const TOOL_BUTTONS = { scroll: "toolScroll", pen: "toolPen", hilite: "toolHilite", eraser: "toolEraser", lasso: "toolLasso" };
  const setTool = (t) => {
    tool = t;
    for (const k in TOOL_BUTTONS) $(TOOL_BUTTONS[k]).classList.toggle("active", k === t);
    canvas.classList.toggle("passthrough", t === "scroll");
    canvas.classList.toggle("eraser", t === "eraser");
    canvas.classList.toggle("lasso", t === "lasso");
    if (t !== "lasso") hideLasso();
  };
  for (const k in TOOL_BUTTONS) $(TOOL_BUTTONS[k]).onclick = () => setTool(k);
  $("btnUndo").onclick = undoLast;
  $("btnAskAi").onclick = askDesktopAi;
  $("btnLassoCancel").onclick = hideLasso;
  $("lassoQuestion").addEventListener("keydown", (ev) => { if (ev.key === "Enter") askDesktopAi(); });
  $("btnPenOnly").onclick = () => { penOnly = !penOnly; $("btnPenOnly").textContent = "Palm Reject: " + (penOnly ? "On" : "Off"); };
  document.querySelectorAll(".swatch").forEach((el) => {
    el.onclick = () => {
      document.querySelectorAll(".swatch").forEach((s) => s.classList.remove("active"));
      el.classList.add("active");
      inkColor = el.dataset.color; tagName = el.dataset.tag; colorName = el.dataset.cname;
    };
  });
  const setOrgMode = (mode) => {
    matOrgMode = mode;
    $("btnOrgFolder").classList.toggle("active", mode === "folder");
    $("btnOrgType").classList.toggle("active", mode === "category");
    if (activeMat) ensureActiveExpanded(activeMat);
    renderDrawer();
  };
  $("btnOrgFolder").onclick = () => setOrgMode("folder");
  $("btnOrgType").onclick = () => setOrgMode("category");
  $("matSearch").addEventListener("input", (ev) => { matQuery = ev.target.value.trim().toLowerCase(); renderDrawer(); });
  $("courseFilter").addEventListener("change", (ev) => {
    courseFilterId = ev.target.value;
    if (courseFilterId) courseOpen.set(courseFilterId, true);
    renderDrawer();
  });
  $("btnScopePage").onclick = () => { annScope = "page"; renderMargin(); };
  $("btnScopeAll").onclick = () => { annScope = "all"; renderMargin(); };
  document.querySelectorAll("#annTagBar .tag-pill").forEach((pill) => {
    pill.onclick = () => {
      annTagFilter = pill.dataset.filter || "all";
      if (annTagFilter === "ai" && !$("chkAi").checked) $("chkAi").checked = true;
      renderMargin();
    };
  });
  $("btnPrev").onclick = () => activeMat && currentPage > 1 && openMaterial(activeMat, currentPage - 1);
  $("btnNext").onclick = () => activeMat && currentPage < (activeMat.pageCount || 1) && openMaterial(activeMat, currentPage + 1);
  $("btnDrawer").onclick = () => $("drawer").classList.toggle("hidden");
  $("btnMargin").onclick = () => $("marginPane").classList.toggle("hidden");
  $("chkAi").onchange = () => {
    if (!$("chkAi").checked && annTagFilter === "ai") annTagFilter = "all";
    renderMargin();
  };
  const submitMarginNote = async () => {
    const val = $("noteInput").value.trim();
    if (!val || !activeMat) return;
    $("noteInput").value = "";
    const params = { materialId: activeMat.id, pageNumber: currentPage, kind: "note", color: colorName, tag: tagName, comment: val };
    if (activeMat.courseId) params.courseId = activeMat.courseId;
    await createAnnotation(params);
  };
  $("btnAddNote").onclick = submitMarginNote;
  $("noteInput").addEventListener("keydown", (ev) => { if (ev.key === "Enter") submitMarginNote(); });
  $("btnModeDocs").onclick = () => {
    $("btnModeDocs").classList.add("active"); $("btnModeCards").classList.remove("active");
    $("docArea").style.display = "flex"; $("cardsArea").style.display = "none"; $("toolbar").style.display = "flex";
  };
  $("btnModeCards").onclick = () => {
    $("btnModeCards").classList.add("active"); $("btnModeDocs").classList.remove("active");
    $("docArea").style.display = "none"; $("cardsArea").style.display = "flex"; $("toolbar").style.display = "none";
    hideLasso();
    renderCards();
  };
  window.addEventListener("resize", resizeCanvas);
  window.addEventListener("online", () => { if (token) connectWs(); });

  function detectDeviceInfo() {
    const ua = navigator.userAgent || "";
    const plat = navigator.platform || "";
    const touch = (navigator.maxTouchPoints || 0) > 1;
    if (ua.indexOf("iPad") >= 0 || (touch && plat.indexOf("Mac") >= 0)) {
      return { deviceName: "iPad", platform: "ipados" };
    }
    if (ua.indexOf("iPhone") >= 0) return { deviceName: "iPhone", platform: "ios" };
    if (ua.indexOf("Android") >= 0) return { deviceName: "Android Tablet", platform: "android" };
    return { deviceName: plat || "Tablet", platform: "web" };
  }

  async function redeem(code, fallbackToExisting) {
    $("pairErr").textContent = "";
    try {
      const info = detectDeviceInfo();
      const res = await fetch("/pair/redeem", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: code.trim(), deviceName: info.deviceName, platform: info.platform }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Invalid or expired pairing code.");
      token = data.deviceToken;
      storage.set(TOKEN_KEY, token);
      history.replaceState({}, "", "/ipad");
      showWork();
      connectWs();
    } catch (e) {
      if (fallbackToExisting && token) {
        history.replaceState({}, "", "/ipad");
        showWork();
        connectWs();
        return;
      }
      $("pairErr").textContent = e.message || String(e);
    }
  }

  function showPair(msg) {
    $("pairView").style.display = "flex";
    $("workView").style.display = "none";
    $("toolbar").style.display = "none";
    $("lassoPanel").hidden = true;
    $("btnDrawer").style.display = "none";
    $("btnModeDocs").style.display = "none";
    $("btnModeCards").style.display = "none";
    $("btnMargin").style.display = "none";
    if (msg) $("pairErr").textContent = msg;
  }
  function showWork() {
    $("pairView").style.display = "none";
    $("workView").style.display = "flex";
    $("toolbar").style.display = "flex";
    $("btnDrawer").style.display = "";
    $("btnModeDocs").style.display = "";
    $("btnModeCards").style.display = "";
    $("btnMargin").style.display = "";
    renderSync();
  }

  $("btnPair").onclick = () => redeem($("codeInput").value, false);
  const urlCode = new URLSearchParams(location.search).get("code");
  if (urlCode) {
    showPair();
    $("codeInput").value = urlCode;
    redeem(urlCode, true);
  } else if (token) {
    showWork();
    connectWs();
  } else {
    showPair();
  }
})();
</script>
</body>
</html>`;
