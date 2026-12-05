/**
 * Desktop-hosted fullscreen iPad / tablet companion PWA (`GET /ipad` & `GET /ipad/manifest.json`).
 *
 * Works with ZERO Apple Developer account, ZERO Mac, and ZERO App Store friction:
 * scan the QR code on Hayzen Desktop -> opens in iPad Safari -> Share -> Add to Home Screen
 * -> fullscreen 120Hz Apple Pencil canvas + live WebSocket annotation sync + Follow-Me + FSRS flashcards.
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
    button, input, textarea { font: inherit; color: inherit; }
    .app { display: flex; flex-direction: column; height: 100dvh; padding-top: env(safe-area-inset-top); }
    .topbar { height: 48px; display: flex; align-items: center; gap: 8px; padding: 0 14px; border-bottom: 1px solid var(--border); background: #101014; flex: none; }
    .brand { font-weight: 700; font-size: 15px; letter-spacing: -0.02em; display: flex; align-items: center; gap: 8px; }
    .dot { width: 8px; height: 8px; border-radius: 99px; background: var(--muted); }
    .dot.live { background: var(--ok); box-shadow: 0 0 8px var(--ok); }
    .pill { border: 1px solid var(--border); background: var(--card2); color: var(--fg); border-radius: 999px; padding: 5px 11px; font-size: 12px; font-weight: 500; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; }
    .pill.active { background: var(--brand); border-color: var(--brand); color: #fff; }
    .pill.ghost { background: transparent; border-color: transparent; color: var(--muted); }
    .spacer { flex: 1; }
    .main { flex: 1; min-height: 0; display: flex; position: relative; overflow: hidden; }
    .drawer { width: 270px; border-right: 1px solid var(--border); background: #101014; overflow-y: auto; padding: 10px; flex: none; }
    .drawer.hidden { display: none; }
    .mat-item { width: 100%; text-align: left; background: transparent; border: 1px solid transparent; border-radius: 10px; padding: 9px 10px; margin-bottom: 4px; cursor: pointer; }
    .mat-item:hover, .mat-item.active { background: var(--card2); border-color: var(--border); }
    .mat-title { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .mat-sub { font-size: 11px; color: var(--muted); margin-top: 2px; }
    .stage { flex: 1; min-width: 0; position: relative; display: flex; flex-direction: column; overflow: hidden; background: #09090b; }
    .canvas-wrap { flex: 1; min-height: 0; overflow: auto; display: flex; justify-content: center; padding: 18px; position: relative; }
    .page-sheet { position: relative; width: min(860px, 100%); min-height: 920px; background: #121216; border: 1px solid var(--border); border-radius: 12px; padding: 28px 32px; box-shadow: 0 12px 40px rgba(0,0,0,.45); }
    .page-text { white-space: pre-wrap; line-height: 1.7; font-size: 15px; color: #e4e4ea; user-select: text; position: relative; z-index: 1; }
    .pdf-frame { width: 100%; height: 920px; border: 0; border-radius: 8px; background: #fff; }
    canvas.ink { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 5; touch-action: none; }
    canvas.ink.passthrough { pointer-events: none; }
    .toolbar { position: fixed; bottom: calc(16px + env(safe-area-inset-bottom)); left: 50%; transform: translateX(-50%); z-index: 30; display: flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 999px; background: rgba(20,20,26,.92); border: 1px solid var(--border); backdrop-filter: blur(14px); box-shadow: 0 10px 30px rgba(0,0,0,.5); }
    .swatch { width: 22px; height: 22px; border-radius: 99px; border: 2px solid transparent; cursor: pointer; }
    .swatch.active { border-color: #fff; transform: scale(1.12); }
    .margin-pane { width: 290px; border-left: 1px solid var(--border); background: #101014; overflow-y: auto; padding: 12px; flex: none; }
    .margin-pane.hidden { display: none; }
    .ann-card { border: 1px solid var(--border); background: var(--card); border-radius: 10px; padding: 9px 11px; margin-bottom: 8px; font-size: 12px; }
    .ann-card.ai { border-color: rgba(168,85,247,.45); background: rgba(168,85,247,.08); }
    .tag { display: inline-block; font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; padding: 2px 6px; border-radius: 99px; background: var(--card2); color: var(--muted); }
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
      <aside id="drawer" class="drawer"></aside>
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
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
          <strong style="font-size:13px">Highlights &amp; AI Notes</strong>
          <label style="font-size:11px;color:var(--muted);display:flex;align-items:center;gap:4px">
            <input id="chkAi" type="checkbox" checked /> AI layer
          </label>
        </div>
        <div style="display:flex;gap:6px;margin-bottom:10px">
          <input id="noteInput" placeholder="Add margin note…" style="flex:1;padding:6px 9px;border-radius:8px;border:1px solid var(--border);background:var(--bg);font-size:12px" />
          <button id="btnAddNote" class="pill active">+</button>
        </div>
        <div id="annList"></div>
      </aside>
    </div>

    <div id="toolbar" class="toolbar" style="display:none">
      <button id="toolScroll" class="pill">Scroll</button>
      <button id="toolPen" class="pill active">Pencil</button>
      <button id="toolHilite" class="pill">Highlight</button>
      <button id="btnPenOnly" class="pill" title="Ignore finger touches while drawing">Palm Reject: On</button>
      <span style="width:1px;height:18px;background:var(--border)"></span>
      <button class="swatch active" data-color="#f4f4f6" data-tag="key" data-cname="yellow" style="background:#f4f4f6" title="White Ink"></button>
      <button class="swatch" data-color="#eab308" data-tag="key" data-cname="yellow" style="background:#eab308" title="Key (Yellow)"></button>
      <button class="swatch" data-color="#ef4444" data-tag="confused" data-cname="red" style="background:#ef4444" title="Confused / Ask AI (Red)"></button>
      <button class="swatch" data-color="#3b82f6" data-tag="exam" data-cname="blue" style="background:#3b82f6" title="Exam-likely (Blue)"></button>
      <button class="swatch" data-color="#22c55e" data-tag="formula" data-cname="green" style="background:#22c55e" title="Formula (Green)"></button>
      <span style="width:1px;height:18px;background:var(--border)"></span>
      <button id="btnPrev" class="pill">‹</button>
      <button id="btnNext" class="pill">›</button>
    </div>
  </div>

<script>
(() => {
  const TOKEN_KEY = "hayzen_ipad_device_token";
  let token = localStorage.getItem(TOKEN_KEY) || "";
  let ws = null, reqSeq = 1;
  const pending = new Map();
  let materials = [], activeMat = null, currentPage = 1, annotations = [], flashcards = [];
  let tool = "pen", penOnly = true, inkColor = "#f4f4f6", tagName = "key", colorName = "yellow";
  let drawing = false, activePoints = [];

  const $ = (id) => document.getElementById(id);
  const canvas = $("inkCanvas");
  const ctx = canvas.getContext("2d");

  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      if (!ws || ws.readyState !== 1) return reject(new Error("Offline"));
      const id = "r" + (reqSeq++);
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ type: "request", id, method, params }));
    });
  }

  function connectWs() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(proto + "//" + location.host + "/rpc?token=" + encodeURIComponent(token));
    ws.onopen = async () => {
      $("statusDot").classList.add("live");
      ws.send(JSON.stringify({ type: "request", id: "sub_ann", method: "annotations.subscribe", params: {} }));
      await loadAll();
    };
    ws.onclose = (ev) => {
      $("statusDot").classList.remove("live");
      if (ev.code === 4401) {
        localStorage.removeItem(TOKEN_KEY);
        token = "";
        showPair("This iPad was revoked on Desktop. Pair again.");
        return;
      }
      setTimeout(() => token && connectWs(), 2000);
    };
    ws.onmessage = (ev) => {
      const f = JSON.parse(ev.data);
      if (f.type === "response" && pending.has(f.id)) {
        const p = pending.get(f.id);
        pending.delete(f.id);
        f.ok ? p.resolve(f.result) : p.reject(new Error(f.error?.message || "RPC failed"));
      } else if (f.type === "event" && f.id === "sub_ann" && f.event) {
        applyOp(f.event);
      }
    };
  }

  function applyOp(op) {
    if (!activeMat || op.materialId !== activeMat.id) return;
    if (op.opType === "delete") {
      annotations = annotations.filter((a) => a.id !== op.annotationId);
    } else if (op.annotation) {
      const idx = annotations.findIndex((a) => a.id === op.annotation.id);
      if (idx >= 0) annotations[idx] = op.annotation;
      else annotations.push(op.annotation);
    }
    renderInk();
    renderMargin();
  }

  async function loadAll() {
    materials = await rpc("materials.list", {});
    renderDrawer();
    if (!activeMat && materials.length > 0) await openMaterial(materials[0], 1);
    flashcards = await rpc("flashcards.list", { dueOnly: false });
  }

  function renderDrawer() {
    const el = $("drawer");
    el.innerHTML = '<div style="font-size:11px;font-weight:600;text-transform:uppercase;color:var(--muted);padding:4px 8px 8px">Course Materials</div>';
    for (const m of materials) {
      const btn = document.createElement("button");
      btn.className = "mat-item" + (activeMat && activeMat.id === m.id ? " active" : "");
      btn.innerHTML = '<div class="mat-title"></div><div class="mat-sub"></div>';
      btn.querySelector(".mat-title").textContent = m.title;
      btn.querySelector(".mat-sub").textContent = (m.modulePath ? m.modulePath + " · " : "") + (m.pageCount || 1) + "p";
      btn.onclick = () => openMaterial(m, 1);
      el.appendChild(btn);
    }
  }

  async function openMaterial(m, page) {
    activeMat = m;
    currentPage = Math.max(1, Math.min(page, m.pageCount || 1));
    renderDrawer();
    $("pageLabel").textContent = m.title + " · p." + currentPage + "/" + (m.pageCount || 1);
    // Notify Desktop Follow-Me cursor
    fetch("/cursors", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ materialId: m.id, pageNumber: currentPage }),
    }).catch(() => {});

    const box = $("pageContent");
    if (m.mimeType === "application/pdf" && m.sha256) {
      box.innerHTML = "";
      const iframe = document.createElement("iframe");
      iframe.className = "pdf-frame";
      iframe.src = "/files/" + m.sha256 + "?token=" + encodeURIComponent(token) + "#page=" + currentPage;
      box.appendChild(iframe);
    } else {
      const pages = await rpc("materials.readPages", { materialId: m.id, startPage: currentPage, endPage: currentPage });
      box.textContent = pages[0]?.textContent || "(No extracted text for this page yet)";
    }

    annotations = await rpc("annotations.list", { materialId: m.id });
    resizeCanvas();
    renderInk();
    renderMargin();
  }

  function resizeCanvas() {
    const rect = $("pageSheet").getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderInk();
  }

  function drawStroke(s, w, h) {
    if (!s.points || s.points.length < 2) return;
    ctx.save();
    ctx.strokeStyle = s.color || "#f4f4f6";
    ctx.lineWidth = Math.max(1.5, (s.width || 0.003) * w);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (s.color && s.color.startsWith("rgba")) ctx.globalCompositeOperation = "source-over";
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

  function renderInk() {
    const rect = $("pageSheet").getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    const pageAnns = annotations.filter((a) => a.pageNumber === currentPage);
    for (const a of pageAnns) {
      for (const s of a.strokes || []) drawStroke(s, rect.width, rect.height);
    }
    if (drawing && activePoints.length > 1) {
      drawStroke({ color: tool === "hilite" ? hexAlpha(inkColor, 0.32) : inkColor, width: tool === "hilite" ? 0.018 : 0.0035, points: activePoints }, rect.width, rect.height);
    }
  }

  function hexAlpha(hex, a) {
    const c = hex.replace("#", "");
    const r = parseInt(c.slice(0, 2), 16), g = parseInt(c.slice(2, 4), 16), b = parseInt(c.slice(4, 6), 16);
    return "rgba(" + r + "," + g + "," + b + "," + a + ")";
  }

  function simplify(pts) {
    if (pts.length <= 2) return pts;
    const out = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const prev = out[out.length - 1];
      if (Math.hypot(pts[i][0] - prev[0], pts[i][1] - prev[1]) >= 0.0025) out.push(pts[i]);
    }
    out.push(pts[pts.length - 1]);
    return out.map(([x, y]) => [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000]);
  }

  function toNorm(ev) {
    const r = canvas.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height))];
  }

  canvas.addEventListener("pointerdown", (ev) => {
    if (!activeMat || tool === "scroll") return;
    if (penOnly && ev.pointerType === "touch") return; // Palm rejection for Apple Pencil
    ev.preventDefault();
    canvas.setPointerCapture(ev.pointerId);
    drawing = true;
    activePoints = [toNorm(ev)];
  });

  canvas.addEventListener("pointermove", (ev) => {
    if (!drawing) return;
    ev.preventDefault();
    const batch = typeof ev.getCoalescedEvents === "function" ? ev.getCoalescedEvents() : [ev];
    for (const e of batch) activePoints.push(toNorm(e));
    renderInk();
  });

  canvas.addEventListener("pointerup", async (ev) => {
    if (!drawing) return;
    drawing = false;
    const pts = simplify(activePoints);
    activePoints = [];
    if (pts.length < 2 || !activeMat) return renderInk();
    const stroke = {
      color: tool === "hilite" ? hexAlpha(inkColor, 0.32) : inkColor,
      width: tool === "hilite" ? 0.018 : 0.0035,
      points: pts,
    };
    try {
      await rpc("annotations.upsert", {
        materialId: activeMat.id,
        pageNumber: currentPage,
        kind: tool === "hilite" ? "highlight" : "ink",
        color: colorName,
        tag: tagName,
        strokes: [stroke],
      });
    } catch {}
  });

  function renderMargin() {
    const showAi = $("chkAi").checked;
    const list = $("annList");
    list.innerHTML = "";
    const filtered = annotations.filter((a) => a.pageNumber === currentPage && (showAi || a.layer !== "ai") && (a.quote || a.comment || a.ocrText));
    if (filtered.length === 0) {
      list.innerHTML = '<p style="font-size:12px;color:var(--muted)">No text notes on this page yet. Highlight, write with Apple Pencil, or add a note above.</p>';
      return;
    }
    for (const a of filtered) {
      const div = document.createElement("div");
      div.className = "ann-card" + (a.layer === "ai" ? " ai" : "");
      div.innerHTML = '<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><span class="tag"></span></div><div class="q"></div><div class="c" style="margin-top:4px;color:var(--muted)"></div>';
      div.querySelector(".tag").textContent = (a.layer === "ai" ? "AI · " : "") + a.tag;
      div.querySelector(".q").textContent = a.quote || a.ocrText || "";
      div.querySelector(".c").textContent = a.comment || "";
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
      for (const [r, lbl] of [[1, "Again"], [2, "Hard"], [3, "Good"], [4, "Easy"]]) {
        const b = document.createElement("button");
        b.className = r === 3 ? "pill active" : "pill";
        b.textContent = lbl;
        b.onclick = async () => {
          await rpc("flashcards.review", { id: card.id, rating: r });
          flipped = false; cardIdx++;
          flashcards = await rpc("flashcards.list", { dueOnly: false });
          renderCards();
        };
        btns.appendChild(b);
      }
    }
  }

  // Controls
  const setTool = (t) => {
    tool = t;
    $("toolScroll").classList.toggle("active", t === "scroll");
    $("toolPen").classList.toggle("active", t === "pen");
    $("toolHilite").classList.toggle("active", t === "hilite");
    canvas.classList.toggle("passthrough", t === "scroll");
  };
  $("toolScroll").onclick = () => setTool("scroll");
  $("toolPen").onclick = () => setTool("pen");
  $("toolHilite").onclick = () => setTool("hilite");
  $("btnPenOnly").onclick = () => { penOnly = !penOnly; $("btnPenOnly").textContent = "Palm Reject: " + (penOnly ? "On" : "Off"); };
  document.querySelectorAll(".swatch").forEach((el) => {
    el.onclick = () => {
      document.querySelectorAll(".swatch").forEach((s) => s.classList.remove("active"));
      el.classList.add("active");
      inkColor = el.dataset.color; tagName = el.dataset.tag; colorName = el.dataset.cname;
    };
  });
  $("btnPrev").onclick = () => activeMat && currentPage > 1 && openMaterial(activeMat, currentPage - 1);
  $("btnNext").onclick = () => activeMat && currentPage < (activeMat.pageCount || 1) && openMaterial(activeMat, currentPage + 1);
  $("btnDrawer").onclick = () => $("drawer").classList.toggle("hidden");
  $("btnMargin").onclick = () => $("marginPane").classList.toggle("hidden");
  $("chkAi").onchange = renderMargin;
  $("btnAddNote").onclick = async () => {
    const val = $("noteInput").value.trim();
    if (!val || !activeMat) return;
    $("noteInput").value = "";
    await rpc("annotations.upsert", { materialId: activeMat.id, pageNumber: currentPage, kind: "note", color: colorName, tag: tagName, comment: val });
  };
  $("btnModeDocs").onclick = () => {
    $("btnModeDocs").classList.add("active"); $("btnModeCards").classList.remove("active");
    $("docArea").style.display = "flex"; $("cardsArea").style.display = "none"; $("toolbar").style.display = "flex";
  };
  $("btnModeCards").onclick = () => {
    $("btnModeCards").classList.add("active"); $("btnModeDocs").classList.remove("active");
    $("docArea").style.display = "none"; $("cardsArea").style.display = "flex"; $("toolbar").style.display = "none";
    renderCards();
  };
  window.addEventListener("resize", resizeCanvas);

  async function redeem(code) {
    $("pairErr").textContent = "";
    try {
      const res = await fetch("/pair/redeem", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: code.trim(), deviceName: navigator.platform || "iPad", platform: "ipados" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Invalid or expired pairing code.");
      token = data.deviceToken;
      localStorage.setItem(TOKEN_KEY, token);
      history.replaceState({}, "", "/ipad");
      showWork();
      connectWs();
    } catch (e) {
      $("pairErr").textContent = e.message || String(e);
    }
  }

  function showPair(msg) {
    $("pairView").style.display = "flex";
    $("workView").style.display = "none";
    $("toolbar").style.display = "none";
    if (msg) $("pairErr").textContent = msg;
  }
  function showWork() {
    $("pairView").style.display = "none";
    $("workView").style.display = "flex";
    $("toolbar").style.display = "flex";
  }

  $("btnPair").onclick = () => redeem($("codeInput").value);
  const urlCode = new URLSearchParams(location.search).get("code");
  if (urlCode && !token) {
    showPair();
    $("codeInput").value = urlCode;
    redeem(urlCode);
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
