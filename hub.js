/* ECIEL OPS — Panel Utama (hub).
 * Data dibaca dinamis dari snapshot data.json tiap modul + live GET Apps Script.
 * TIDAK ada angka data yang di-hardcode. Semua metrik dihitung dari DATA.
 * Modul internal (shutdown/inspection/staging/bse) tidak disentuh sama sekali.
 */
const SHUT_CFG = window.SHUTDOWN_CONFIG || { APPS_SCRIPT_URL: "" };
const INSP_CFG = window.INSPECTION_CONFIG || { APPS_SCRIPT_URL: "" };
const BSE_CFG = window.BSE_CONFIG || { APPS_SCRIPT_URL: "" };

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const fmtNum = n => (n ?? 0).toLocaleString("id-ID");
const fmtM = n => "Rp " + (n / 1e9).toFixed(1) + " M";
const fmtRp = n => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n || 0);
const fmtDate = s => { if (!s) return "—"; const d = new Date(s.length > 10 ? s : s + "T00:00:00"); if (isNaN(d)) return s; return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }); };
const fmtDateTime = s => { if (!s) return "—"; const d = new Date(s); if (isNaN(d)) return s; return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) + " " + d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }); };
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const todayStr = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };

/* ---------- Tema ---------- */
function getTheme() { return localStorage.getItem("hub-theme") || "dark"; }
function applyTheme(t) {
  document.documentElement.setAttribute("data-theme", t);
  localStorage.setItem("hub-theme", t);
  const b = $("#themeBtn"); if (b) b.innerHTML = t === "dark" ? ICON.moon : ICON.sun;
  $$(".theme-opt").forEach(x => x.classList.toggle("active", x.dataset.themeOpt === t));
  renderCharts();
}
function toggleTheme() { applyTheme(getTheme() === "dark" ? "light" : "dark"); }

/* ---------- Ikon (Lucide-style, inline SVG) ---------- */
const IC = (p, vb) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const ICON = {
  dash: IC('<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>'),
  wrench: IC('<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>'),
  clip: IC('<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>'),
  msg: IC('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'),
  box: IC('<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>'),
  db: IC('<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>'),
  sun: IC('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>'),
  moon: IC('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'),
  refresh: IC('<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>'),
  arrow: IC('<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>'),
  warn: IC('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>'),
  check: IC('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'),
  clock: IC('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'),
  sliders: IC('<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>'),
  chevL: IC('<path d="m15 18-6-6 6-6"/>'),
  menu: IC('<line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/>'),
};

/* ---------- Chart (ECharts via CDN, deep-merge legend/tooltip) ---------- */
let _echartsPromise = null;
function loadECharts() {
  if (window.echarts) return Promise.resolve(window.echarts);
  if (_echartsPromise) return _echartsPromise;
  _echartsPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/echarts@5.5.0/dist/echarts.min.js";
    s.onload = () => window.echarts ? resolve(window.echarts) : reject(new Error("ECharts gagal dimuat"));
    s.onerror = () => reject(new Error("Gagal memuat ECharts dari CDN"));
    document.head.appendChild(s);
  });
  return _echartsPromise;
}
const _charts = {};
function cssVar(name) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (v) return v;
  // Fallback bila CSS belum termuat (atau getComputedStyle tidak mengembalikan
  // custom property, mis. di lingkungan uji): pakai nilai tema yang sama.
  const dark = getTheme() !== "light";
  const map = { "--text": dark ? "#F1F5F9" : "#0F172A", "--muted": dark ? "#94A3B8" : "#64748B", "--elev": dark ? "#1E293B" : "#F8FAFC", "--border": dark ? "#263244" : "#E2E8F0", "--card": dark ? "#151E2D" : "#FFFFFF" };
  return map[name] || "#94A3B8";
}
function chartBase() {
  return {
    textStyle: { fontFamily: "Inter, system-ui, sans-serif", color: cssVar("--muted") },
    tooltip: { trigger: "item", backgroundColor: cssVar("--elev"), borderColor: cssVar("--border"), textStyle: { color: cssVar("--text"), fontSize: 12 } },
    legend: { textStyle: { color: cssVar("--text"), fontSize: 11 }, itemWidth: 12, itemHeight: 8 }
  };
}
function renderChart(elId, option) {
  const el = document.getElementById(elId);
  if (!el) return;
  loadECharts().then(() => {
    if (!el.isConnected) return;
    if (_charts[elId]) _charts[elId].dispose();
    const c = echarts.init(el);
    _charts[elId] = c;
    // Deep-merge legend + tooltip (pelajaran bug dark mode kemarin): Object.assign
    // dangkal menimpa legend/tooltip chartBase bila chart memberi legend sendiri,
    // sehingga warna teks tema hilang dan legend jadi hitam-di-hitam.
    const base = chartBase();
    const merged = Object.assign({}, base, option);
    merged.legend = Object.assign({}, base.legend, option.legend || {});
    merged.legend.textStyle = Object.assign({}, base.legend.textStyle, (option.legend || {}).textStyle || {});
    merged.tooltip = Object.assign({}, base.tooltip, option.tooltip || {});
    merged.tooltip.textStyle = Object.assign({}, base.tooltip.textStyle, (option.tooltip || {}).textStyle || {});
    c.setOption(merged);
  }).catch(() => {
    el.innerHTML = '<div class="chart-empty">Chart tidak dapat dimuat (CDN tidak terjangkau). Angka tetap tersedia di kartu modul ini.</div>';
  });
}
function resizeCharts() { Object.values(_charts).forEach(c => { try { c.resize(); } catch (e) { } }); }
window.addEventListener("resize", resizeCharts);

/* ---------- State ---------- */
const S = {
  shutdown: { snap: null, live: null, liveOk: false, syncAt: null },
  inspection: { snap: null, live: null, liveOk: false, syncAt: null },
  staging: { entries: null, tf: null, tfOk: false, syncAt: null },
  bse: { snap: null, live: null, liveOk: false, syncAt: null },
  wo: { snap: null, live: null, liveOk: false, syncAt: null },
};
const liveCount = () => ["shutdown", "inspection", "bse"].filter(k => S[k].liveOk).length + (S.staging.tfOk ? 1 : 0);

/* ---------- Fetch helpers ---------- */
async function fetchJSON(url, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { cache: "no-store", signal: ctrl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
async function fetchText(url, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { cache: "no-store", signal: ctrl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}

/* ---------- Agregasi ---------- */
const lineIsDone = l => l.status === "Done Supply" || l.status === "Executed";
function orderStats(data) {
  const os = data.orders || [];
  const lines = os.flatMap(o => o.lines || []);
  const done = lines.filter(lineIsDone).length;
  const withPO = os.filter(o => o.po).length;
  const totalValue = os.reduce((a, o) => a + (o.totalPrice || 0), 0);
  const doneVal = lines.filter(lineIsDone).reduce((a, l) => a + (l.actPrice || 0), 0);
  const outstanding = Math.max(0, totalValue - doneVal);
  const irs = new Set(os.filter(o => o.ir).map(o => o.ir));
  const wos = new Set(lines.filter(l => l.wo).map(l => l.wo));
  const sc = {};
  os.forEach(o => { sc[o.status] = (sc[o.status] || 0) + 1; });
  const t = todayStr();
  let odLines = 0; const odPO = new Set();
  lines.forEach(l => { if (l.etaDate && l.etaDate < t && !lineIsDone(l)) { odLines++; if (l.po) odPO.add(l.po); } });
  return {
    orders: os.length, lines: lines.length, done, pctDone: pct(done, lines.length),
    ir: (data.meta && data.meta.irOrders) || irs.size,
    findings: (data.meta && data.meta.totalFinding) || wos.size,
    withPO, withoutPO: os.length - withPO, coverage: pct(withPO, os.length),
    totalValue, outstanding, statusCounts: sc,
    noIR: os.filter(o => !o.ir).length,
    waitingSupply: sc["Waiting Supply"] || 0,
    overdueLines: odLines, overduePOs: odPO.size,
    snapshot: (data.meta && data.meta.snapshot) || "",
    source: (data.meta && data.meta.source) || "",
  };
}

/* WO OPEN: snapshot-only (tidak ada live Apps Script). Semua angka dihitung
 * dari wo/data.json (totals) — tidak ada angka data yang di-hardcode. */
function woStats(data) {
  const t = (data && data.totals) || {};
  const total = t.totalWo || 0, closed = t.closed || 0;
  return {
    total, authorised: t.authorised || 0, closed,
    achievement: total ? Math.round(closed / total * 1000) / 10 : 0,
    irComplete: t.irComplete || 0, irPartial: t.irPartial || 0,
    ready: t.ready || 0, waiting: t.waiting || 0,
    snapshot: (data.meta && data.meta.snapshot) || "",
    source: (data.meta && data.meta.source) || "",
    ir: (data.meta && data.meta.ir) || 0,
    rows: (data.meta && data.meta.rows) || 0,
  };
}
function shutdownStats(data) {
  const list = (data && data.shutdowns) || [];
  const units = list.map(s => {
    const jobs = s.jobs || [];
    const done = jobs.filter(j => j.status === 100).length;
    return {
      key: s.key, title: s.title, model: (s.unit && s.unit.model) || "",
      jobs: jobs.length, done, pct: jobs.length ? Math.round(jobs.reduce((a, j) => a + (j.status || 0), 0) / jobs.length) : 0,
      todayJobs: (s.todayJobs || []).length,
      problem: (s.problemPending && s.problemPending.text) || "",
      estFinish: (s.schedule && s.schedule.est_finish_datetime) || "",
      dateReport: (s.schedule && s.schedule.date_report) || "",
    };
  });
  const jobs = units.reduce((a, u) => a + u.jobs, 0);
  const done = units.reduce((a, u) => a + u.done, 0);
  const todayJobs = units.reduce((a, u) => a + u.todayJobs, 0);
  const problems = units.filter(u => u.problem);
  const latestReport = units.map(u => u.dateReport).filter(Boolean).sort().pop() || "";
  return { projects: units.length, jobs, done, pct: pct(done, jobs), units, todayJobs, problems, latestReport };
}
function parseStagingHTML(html) {
  const cards = html.split('<section class="card">').slice(1);
  const entries = [];
  cards.forEach(c => {
    const h = c.match(/<h2>(\d{2}-\d{2}-\d{4})\s*—\s*([A-Z0-9]+)<\/h2>/);
    const n = c.match(/Jumlah temuan:\s*(\d+)/);
    if (h) entries.push({ date: h[1], unit: h[2], findings: n ? parseInt(n[1], 10) : 0 });
  });
  const total = entries.reduce((a, e) => a + e.findings, 0);
  const byUnit = {};
  entries.forEach(e => { byUnit[e.unit] = (byUnit[e.unit] || 0) + e.findings; });
  const top = Object.entries(byUnit).map(([unit, n]) => ({ unit, n })).sort((a, b) => b.n - a.n);
  const latest = entries.map(e => e.date).sort((a, b) => {
    const p = s => s.split("-").reverse().join("-");
    return p(a) < p(b) ? -1 : 1;
  }).pop() || "";
  return { entries: entries.length, findings: total, top, latest, list: entries };
}

/* ---------- Load ---------- */
async function loadSnapshots() {
  const [sh, ins, bse, stg, wo] = await Promise.allSettled([
    fetchJSON("./shutdown/data.json"),
    fetchJSON("./inspection/data.json"),
    fetchJSON("./bse/data.json"),
    fetchText("./staging/"),
    fetchJSON("./wo/data.json"),
  ]);
  if (sh.status === "fulfilled") S.shutdown.snap = sh.value;
  if (ins.status === "fulfilled") S.inspection.snap = ins.value;
  if (bse.status === "fulfilled") S.bse.snap = bse.value;
  if (wo.status === "fulfilled") S.wo.snap = wo.value;
  if (stg.status === "fulfilled") { try { S.staging.entries = parseStagingHTML(stg.value); } catch (e) { S.staging.entries = null; } }
  renderAll();
}
async function loadLive() {
  const jobs = [];
  if (SHUT_CFG.APPS_SCRIPT_URL) jobs.push(fetchJSON(SHUT_CFG.APPS_SCRIPT_URL + "?action=get").then(d => {
    if (d && d.ok && Array.isArray(d.shutdowns)) { S.shutdown.live = { shutdowns: d.shutdowns }; S.shutdown.liveOk = true; S.shutdown.syncAt = new Date().toISOString(); }
  }).catch(() => { }));
  if (INSP_CFG.APPS_SCRIPT_URL) jobs.push(fetchJSON(INSP_CFG.APPS_SCRIPT_URL + "?action=get").then(d => {
    if (d && d.ok && d.data && Array.isArray(d.data.orders)) { S.inspection.live = d.data; S.inspection.liveOk = true; S.inspection.syncAt = new Date().toISOString(); }
  }).catch(() => { }));
  if (BSE_CFG.APPS_SCRIPT_URL) jobs.push(fetchJSON(BSE_CFG.APPS_SCRIPT_URL + "?action=get").then(d => {
    if (d && d.ok && d.data && Array.isArray(d.data.orders)) { S.bse.live = d.data; S.bse.liveOk = true; S.bse.syncAt = new Date().toISOString(); }
  }).catch(() => { }));
  if (INSP_CFG.APPS_SCRIPT_URL) jobs.push(fetchJSON(INSP_CFG.APPS_SCRIPT_URL + "?action=timeframeFull").then(d => {
    if (d && d.ok && Array.isArray(d.rows)) { S.staging.tf = d.rows; S.staging.tfOk = true; S.staging.syncAt = new Date().toISOString(); }
    else if (Array.isArray(d)) { S.staging.tf = d; S.staging.tfOk = true; S.staging.syncAt = new Date().toISOString(); }
  }).catch(() => { }));
  await Promise.allSettled(jobs);
  renderAll();
}

/* ---------- Render (atomik) ----------
 * Satu pass render = SATU objek view yang dibangun sekali dari S.
 * Semua seksi (KPI, kartu modul, attention, tabel sumber, chart) hanya
 * membaca view itu — tidak ada seksi yang membaca S langsung atau
 * menghitung ulang dari dataset lain, jadi angka snapshot dan live
 * tidak mungkin tercampur dalam satu tampilan.
 * Definisi findings = sama seperti halaman Backlog Wheel (app.js:640):
 * meta.totalFinding (distinct WO keseluruhan dari MASTER) bila ada,
 * fallback distinct WO dari lines. Diverifikasi langsung: di tiap
 * dataset, kedua cara ini menghasilkan angka yang sama (snapshot dan
 * live masing-masing konsisten); selisih 1 WO antara snapshot dan live
 * adalah beda generasi data, bukan beda definisi — jadi satu pass tidak
 * akan pernah menampilkan angka snapshot di satu seksi dan angka live
 * di seksi lain.
 */
let LAST_VIEW = null;
function buildView() {
  const sh = S.shutdown.live || S.shutdown.snap;
  const ins = S.inspection.live || S.inspection.snap;
  const bse = S.bse.live || S.bse.snap;
  const syncs = [S.shutdown.syncAt, S.inspection.syncAt, S.bse.syncAt, S.staging.syncAt].filter(Boolean);
  const latestSync = syncs.sort().pop() || null;
  const latestSnap = ["shutdown", "inspection", "bse", "staging"].map(snapDate).filter(Boolean).sort().pop() || "";
  return {
    liveCount: liveCount(),
    latestSync, latestSnap,
    shutdown: sh ? shutdownStats(sh) : null,
    shutdownSrc: srcLabel("shutdown"),
    shutdownSnap: snapDate("shutdown"),
    shutdownLive: S.shutdown.liveOk,
    inspection: ins ? orderStats(ins) : null,
    inspectionSrc: srcLabel("inspection"),
    inspectionSnap: snapDate("inspection"),
    inspectionLive: S.inspection.liveOk,
    bse: bse ? orderStats(bse) : null,
    bseSrc: srcLabel("bse"),
    bseSnap: snapDate("bse"),
    bseLive: S.bse.liveOk,
    wo: S.wo.snap ? woStats(S.wo.snap) : null,
    woSrc: srcLabel("wo"),
    woSnap: snapDate("wo"),
    staging: S.staging.entries,
    stagingTf: S.staging.tf,
    stagingTfOk: S.staging.tfOk,
    stagingSrc: srcLabel("staging"),
    stagingSnap: snapDate("staging"),
  };
}
const MOD_URL = { shutdown: "./shutdown/", inspection: "./inspection/", staging: "./staging/", bse: "./bse/", wo: "./wo/" };
function srcLabel(mod) {
  const st = S[mod];
  if (mod === "staging") return S.staging.tfOk ? "Live: Timeframe Sheet" : (S.staging.entries ? "Snapshot: staging/index.html" : "Tidak tersedia");
  return st.liveOk ? "Live: Google Sheet" : (st.snap ? "Snapshot: data.json" : "Tidak tersedia");
}
function snapDate(mod) {
  if (mod === "shutdown") return S.shutdown.liveOk ? "" : shutdownStats(S.shutdown.snap || {}).latestReport;
  if (mod === "inspection") return (S.inspection.live || S.inspection.snap || {}).meta?.snapshot || "";
  if (mod === "bse") return (S.bse.live || S.bse.snap || {}).meta?.snapshot || "";
  if (mod === "wo") return (S.wo.snap || {}).meta?.snapshot || "";
  if (mod === "staging") return S.staging.entries ? S.staging.entries.latest : "";
  return "";
}
function renderAll() {
  LAST_VIEW = buildView();
  const v = LAST_VIEW;
  renderSyncUI(v);
  renderKPIs(v);
  renderShutdownCard(v);
  renderInspectionCard(v);
  renderStagingCard(v);
  renderBseCard(v);
  renderWoCard(v);
  renderAttention(v);
  renderSources(v);
  renderCharts(v);
}
function renderSyncUI(v) {
  const n = v.liveCount;
  const dot = $("#syncDot"), txt = $("#syncText"), lu = $("#lastUpdate"), mini = $("#syncMini");
  if (dot) dot.className = "sync-dot " + (n === 4 ? "live" : n > 0 ? "part" : "");
  if (txt) txt.textContent = n === 4 ? "Live: 4/5 modul" : n > 0 ? `Live ${n}/5 modul • sisanya snapshot` : "Snapshot lokal";
  if (lu) lu.textContent = "Update terakhir: " + (v.latestSync ? fmtDateTime(v.latestSync) : (v.latestSnap ? fmtDate(v.latestSnap) + " (snapshot)" : "—"));
  if (mini) mini.textContent = (n ? `Live ${n}/5 modul` : "Snapshot lokal") + " • snapshot terbaru " + (v.latestSnap ? fmtDate(v.latestSnap) : "—");
  const d = $("#todayDate"); if (d) d.textContent = new Date().toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const f = $("#freshInfo"); if (f) f.textContent = v.latestSync ? "Sinkronisasi live aktif • " + fmtDateTime(v.latestSync) : "Menampilkan snapshot • terakhir " + (v.latestSnap ? fmtDate(v.latestSnap) : "—");
}
function kpiCard(label, value, sub, src, color, icon, href) {
  return `<a class="kpi" href="${href}" style="--kc:${color}"><span class="ic">${icon}</span><div class="l">${esc(label)}</div><div class="v">${value}</div><div class="s">${sub}</div><div class="src">${esc(src)}</div></a>`;
}
function renderKPIs(v) {
  const el = $("#kpiGrid"); if (!el) return;
  const shS = v.shutdown;
  const inS = v.inspection;
  const bsS = v.bse;
  const st = v.staging;
  el.innerHTML =
    kpiCard("Active Shutdown Projects", shS ? fmtNum(shS.projects) : "—", shS ? shS.units.map(u => u.key).join(" • ") : "tidak tersedia", "JSS Shutdown", "#3B82F6", ICON.wrench, "./shutdown/") +
    kpiCard("Total Shutdown Jobs", shS ? fmtNum(shS.jobs) : "—", shS ? `${fmtNum(shS.done)} selesai (${shS.pct}%)` : "tidak tersedia", "JSS Shutdown", "#3B82F6", ICON.wrench, "./shutdown/") +
    kpiCard("Backlog Wheel Orders", inS ? fmtNum(inS.orders) : "—", inS ? `${fmtNum(inS.ir)} IR • ${fmtNum(inS.findings)} finding` : "tidak tersedia", "Monitoring Backlog Wheel", "#14B8A6", ICON.clip, "./inspection/") +
    kpiCard("Backlog Findings", inS ? fmtNum(inS.findings) : "—", inS ? `WO distinct • ${inS.pctDone}% baris Done` : "tidak tersedia", "Monitoring Backlog Wheel", "#14B8A6", ICON.clip, "./inspection/") +
    kpiCard("Staging Findings", st ? fmtNum(st.findings) : "—", st ? `${fmtNum(st.entries)} entri staging` : "tidak tersedia", "Staging Temuan WA", "#F59E0B", ICON.msg, "./staging/") +
    kpiCard("Daily Order Outstanding", bsS ? fmtM(bsS.outstanding) : "—", bsS ? `dari total ${fmtM(bsS.totalValue)} • ${fmtNum(bsS.orders)} order` : "tidak tersedia", "Daily Order BSE", "#8B5CF6", ICON.box, "./bse/");
}
function modFoot(mod, updText) {
  return `<div class="mod-foot"><span class="upd">${updText}</span><span class="open-btn">Open Module ${ICON.arrow}</span></div>`;
}
function renderShutdownCard(v) {
  const card = $("#modShutdown"); if (!card) return;
  const s = v.shutdown;
  if (!s) { card.querySelector(".mod-body").innerHTML = `<div class="empty">Data shutdown tidak tersedia.</div>`; return; }
  card.querySelector(".mod-body").innerHTML =
    `<div class="mod-stats">
      <div class="mstat"><div class="l">Proyek aktif</div><div class="v">${fmtNum(s.projects)}</div><div class="s">shutdown</div></div>
      <div class="mstat"><div class="l">Total jobs</div><div class="v">${fmtNum(s.jobs)}</div><div class="s">${fmtNum(s.done)} selesai</div></div>
      <div class="mstat"><div class="l">Today Job</div><div class="v">${fmtNum(s.todayJobs)}</div><div class="s">job hari ini</div></div>
      <div class="mstat"><div class="l">Problem/Pending</div><div class="v">${fmtNum(s.problems.length)}</div><div class="s">shutdown bermasalah</div></div>
      <div class="mstat"><div class="l">Progress rata-rata</div><div class="v">${s.pct}%</div><div class="s">${fmtNum(s.done)}/${fmtNum(s.jobs)} job selesai</div></div>
      <div class="mstat"><div class="l">Est. Finish</div><div class="v" style="font-size:14px">${s.units.length ? fmtDate(s.units.map(u => u.estFinish).filter(Boolean).sort().pop() || "") : "—"}</div><div class="s">paling akhir</div></div>
    </div>` +
    s.units.map(u => `<div class="unit-row"><div class="ur-top"><span><b>${esc(u.key)}</b> • ${esc(u.model)} • ${u.done}/${u.jobs} job</span><b>${u.pct}%</b></div><div class="progress"><i style="width:${u.pct}%"></i></div>${u.problem ? `<div class="note" style="margin-top:4px;color:var(--accent2)">Problem/Pending: ${esc(u.problem)}</div>` : ""}</div>`).join("");
  card.querySelector(".mod-foot").outerHTML = modFoot("shutdown", `${v.shutdownSrc} • ${s.latestReport ? "laporan " + fmtDate(s.latestReport) : ""}`);
}
function renderInspectionCard(v) {
  const card = $("#modInspection"); if (!card) return;
  const s = v.inspection;
  if (!s) { card.querySelector(".mod-body").innerHTML = `<div class="empty">Data inspection tidak tersedia.</div>`; return; }
  card.querySelector(".mod-body").innerHTML =
    `<div class="mod-stats">
      <div class="mstat"><div class="l">Total order</div><div class="v">${fmtNum(s.orders)}</div><div class="s">${fmtNum(s.ir)} IR</div></div>
      <div class="mstat"><div class="l">Findings</div><div class="v">${fmtNum(s.findings)}</div><div class="s">WO distinct</div></div>
      <div class="mstat"><div class="l">Completion</div><div class="v">${s.pctDone}%</div><div class="s">${fmtNum(s.done)}/${fmtNum(s.lines)} baris</div></div>
      <div class="mstat"><div class="l">PO coverage</div><div class="v">${s.coverage}%</div><div class="s">${fmtNum(s.withPO)} sudah PO</div></div>
      <div class="mstat"><div class="l">Belum PO</div><div class="v">${fmtNum(s.withoutPO)}</div><div class="s">order</div></div>
      <div class="mstat"><div class="l">Outstanding</div><div class="v">${fmtM(s.outstanding)}</div><div class="s">dari ${fmtM(s.totalValue)}</div></div>
    </div><div class="chart" id="chInspDonut"></div>`;
  card.querySelector(".mod-foot").outerHTML = modFoot("inspection", `${v.inspectionSrc} • snapshot ${fmtDate(v.inspectionSnap)}`);
}
function renderStagingCard(v) {
  const card = $("#modStaging"); if (!card) return;
  const st = v.staging;
  if (!st) { card.querySelector(".mod-body").innerHTML = `<div class="empty">Data staging tidak tersedia.</div>`; return; }
  const tfWaiting = v.stagingTf ? v.stagingTf.filter(r => r.section === "Staging" && r.status !== "DONE").length : null;
  card.querySelector(".mod-body").innerHTML =
    `<div class="mod-stats">
      <div class="mstat"><div class="l">Entri staging</div><div class="v">${fmtNum(st.entries)}</div><div class="s">unit</div></div>
      <div class="mstat"><div class="l">Total temuan</div><div class="v">${fmtNum(st.findings)}</div><div class="s">temuan WA</div></div>
      <div class="mstat"><div class="l">Menunggu proses</div><div class="v">${tfWaiting === null ? "—" : fmtNum(tfWaiting)}</div><div class="s">${tfWaiting === null ? "status Timeframe tidak tersedia" : "draft Timeframe WAIT CALL"}</div></div>
    </div><div class="chart" id="chStagingTop"></div>`;
  card.querySelector(".mod-foot").outerHTML = modFoot("staging", `${v.stagingSrc} • update terakhir ${fmtDate(st.latest)}`);
}
function renderBseCard(v) {
  const card = $("#modBse"); if (!card) return;
  const s = v.bse;
  if (!s) { card.querySelector(".mod-body").innerHTML = `<div class="empty">Data BSE tidak tersedia.</div>`; return; }
  card.querySelector(".mod-body").innerHTML =
    `<div class="mod-stats">
      <div class="mstat"><div class="l">Total order</div><div class="v">${fmtNum(s.orders)}</div><div class="s">${fmtNum(s.ir)} IR</div></div>
      <div class="mstat"><div class="l">Sudah PO</div><div class="v">${fmtNum(s.withPO)}</div><div class="s">coverage ${s.coverage}%</div></div>
      <div class="mstat"><div class="l">Belum PO</div><div class="v">${fmtNum(s.withoutPO)}</div><div class="s">order</div></div>
      <div class="mstat"><div class="l">Completion</div><div class="v">${s.pctDone}%</div><div class="s">${fmtNum(s.done)}/${fmtNum(s.lines)} baris</div></div>
      <div class="mstat"><div class="l">Outstanding</div><div class="v">${fmtM(s.outstanding)}</div><div class="s">dari ${fmtM(s.totalValue)}</div></div>
      <div class="mstat"><div class="l">Baris diterima</div><div class="v">${fmtNum(s.done)}</div><div class="s">baris Done Supply</div></div>
    </div><div class="chart" id="chBseStack"></div>`;
  card.querySelector(".mod-foot").outerHTML = modFoot("bse", `${v.bseSrc} • snapshot ${fmtDate(v.bseSnap)}`);
}

function renderWoCard(v) {
  const card = $("#modWo"); if (!card) return;
  const s = v.wo;
  if (!s) { card.querySelector(".mod-body").innerHTML = `<div class="empty">Data WO OPEN tidak tersedia.</div>`; return; }
  card.querySelector(".mod-body").innerHTML =
    `<div class="mod-stats">
      <div class="mstat"><div class="l">Total WO</div><div class="v">${fmtNum(s.total)}</div><div class="s">${fmtNum(s.ir)} IR</div></div>
      <div class="mstat"><div class="l">Authorised (Open)</div><div class="v">${fmtNum(s.authorised)}</div><div class="s">belum closed</div></div>
      <div class="mstat"><div class="l">Closed</div><div class="v">${fmtNum(s.closed)}</div><div class="s">sudah selesai</div></div>
      <div class="mstat"><div class="l">Achievement</div><div class="v">${s.achievement}%</div><div class="s">Closed &divide; Total WO</div></div>
      <div class="mstat"><div class="l">IR Complete</div><div class="v">${fmtNum(s.irComplete)}</div><div class="s">material lengkap</div></div>
      <div class="mstat"><div class="l">IR Partial</div><div class="v">${fmtNum(s.irPartial)}</div><div class="s">material belum lengkap</div></div>
    </div>`;
  card.querySelector(".mod-foot").outerHTML = modFoot("wo", `${v.woSrc} \u2022 snapshot ${fmtDate(v.woSnap)}`);
}
function renderCharts(view) {
  // Chart memakai view yang sama dengan seksi teks (LAST_VIEW bila dipanggil
  // dari toggle tema) — angka chart tidak boleh berasal dari dataset lain.
  const v = view || LAST_VIEW || buildView();
  // Inspection PO donut
  const ins = v.inspection;
  if (ins) {
    const s = ins;
    const total = (s.withPO || 0) + (s.withoutPO || 0);
    const pctOf = v2 => total ? Math.round(v2 / total * 100) : 0;
    renderChart("chInspDonut", {
      tooltip: { trigger: "item", formatter: p => `${p.name}: ${fmtNum(p.value)} order (${p.percent}%)` },
      // Label persen TIDAK di dalam/luar ring: ring tipis (42%–70% di kartu
      // 180px) lebih sempit dari lebar teks "38%"/"62%", jadi label inside
      // meluber dan hilang di light mode (terverifikasi live 13:52 WIB);
      // label outside di container sekecil ini mendarat 0–9px dari tepi atas
      // dan menempel legend bawah. Persen tampil di legend + angka utama di
      // tengah donut — keduanya pakai warna teks tema, terbaca di dark dan
      // light mode. Dipilih pendekatan ini (alternatif yang diterima).
      title: {
        text: s.coverage + "%", subtext: "Coverage",
        left: "center", top: "36%",
        textStyle: { color: cssVar("--text"), fontSize: 20, fontWeight: 800 },
        subtextStyle: { color: cssVar("--muted"), fontSize: 10 }
      },
      legend: {
        bottom: 0, icon: "circle", itemWidth: 8, itemHeight: 8, itemGap: 10,
        textStyle: { fontSize: 10 },
        formatter: name => name === "Sudah PO" ? `Sudah PO — ${pctOf(s.withPO)}%` : `Belum PO — ${pctOf(s.withoutPO)}%`
      },
      series: [{
        type: "pie", radius: ["42%", "70%"], center: ["50%", "46%"],
        label: { show: false }, labelLine: { show: false },
        itemStyle: { borderColor: cssVar("--card"), borderWidth: 2 },
        data: [
          { value: s.withPO, name: "Sudah PO", itemStyle: { color: "#22C55E" } },
          { value: s.withoutPO, name: "Belum PO", itemStyle: { color: "#F59E0B" } }
        ]
      }]
    });
  }
  // Staging top 5 units
  const st = v.staging;
  if (st) {
    const top = st.top.slice(0, 5);
    renderChart("chStagingTop", {
      grid: { left: 8, right: 46, top: 8, bottom: 8, containLabel: true },
      xAxis: { type: "value", axisLabel: { fontSize: 10 } },
      yAxis: { type: "category", data: top.map(t => t.unit).reverse(), axisLabel: { fontSize: 11 } },
      tooltip: { trigger: "axis", formatter: ps => `${ps[0].name}<br/>Temuan: <b>${fmtNum(ps[0].value)}</b>` },
      series: [{
        type: "bar", barWidth: 16, itemStyle: { color: "#F59E0B" },
        label: { show: true, position: "right", color: cssVar("--text"), fontSize: 11, fontWeight: 700 },
        data: top.map(t => t.n).reverse()
      }]
    });
  }
  // BSE stacked status bar
  const bse = v.bse;
  if (bse) {
    const s = bse;
    const STAGES = [
      { k: "No Status", color: "#64748B" }, { k: "Waiting RO", color: "#38BDF8" },
      { k: "Waiting Supply", color: "#F59E0B" }, { k: "Partial Received", color: "#2DD4BF" },
      { k: "Sebagian Done", color: "#A78BFA" }, { k: "Done Supply", color: "#22C55E" },
    ];
    const total = s.orders || 1;
    renderChart("chBseStack", {
      grid: { left: 8, right: 8, top: 8, bottom: 8, containLabel: false },
      xAxis: { type: "value", show: false, max: total },
      yAxis: { type: "category", data: ["Order"], axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false } },
      tooltip: { trigger: "item", formatter: p => `${p.seriesName}: ${fmtNum(p.value)} order (${pct(p.value, total)}%)` },
      legend: { bottom: 0, icon: "circle", itemWidth: 8, itemHeight: 8, itemGap: 8, textStyle: { fontSize: 10 } },
      series: STAGES.map(st2 => ({
        name: st2.k, type: "bar", stack: "total", barWidth: 26, itemStyle: { color: st2.color },
        label: { show: true, position: "inside", color: "#fff", fontSize: 10, fontWeight: 700, formatter: p => p.value >= 15 ? fmtNum(p.value) : "" },
        labelLayout: { hideOverlap: true },
        data: [s.statusCounts[st2.k] || 0]
      }))
    });
  }
}
function renderAttention(v) {
  const el = $("#attList"); if (!el) return;
  const items = [];
  const sh = v.shutdown;
  const ins = v.inspection;
  const bse = v.bse;
  if (sh) {
    sh.problems.forEach(p => items.push({ sev: "red", icon: ICON.warn, html: `<b>${esc(p.key)}</b> — Problem/Pending: ${esc(p.problem)}`, href: "./shutdown/" }));
  }
  if (ins) {
    const s = ins;
    if (s.withoutPO) items.push({ sev: "amber", icon: ICON.warn, html: `<b>${fmtNum(s.withoutPO)} order Backlog Wheel</b> belum punya PO`, href: "./inspection/" });
    if (s.waitingSupply) items.push({ sev: "amber", icon: ICON.clock, html: `<b>${fmtNum(s.waitingSupply)} order Backlog Wheel</b> menunggu supply (PO sudah ada, belum diterima)`, href: "./inspection/" });
    if (s.overdueLines) items.push({ sev: "red", icon: ICON.warn, html: `<b>${fmtNum(s.overdueLines)} baris Backlog Wheel (${fmtNum(s.overduePOs)} PO)</b> ETA sudah lewat dan belum diterima`, href: "./inspection/" });
    if (s.noIR) items.push({ sev: "blue", icon: ICON.clip, html: `<b>${fmtNum(s.noIR)} order Backlog Wheel</b> belum punya IR`, href: "./inspection/" });
  }
  if (bse) {
    const s = bse;
    if (s.withoutPO) items.push({ sev: "amber", icon: ICON.warn, html: `<b>${fmtNum(s.withoutPO)} order BSE</b> belum punya PO`, href: "./bse/" });
    if (s.waitingSupply) items.push({ sev: "amber", icon: ICON.clock, html: `<b>${fmtNum(s.waitingSupply)} order BSE</b> menunggu supply`, href: "./bse/" });
    if (s.overdueLines) items.push({ sev: "red", icon: ICON.warn, html: `<b>${fmtNum(s.overdueLines)} baris BSE (${fmtNum(s.overduePOs)} PO)</b> ETA sudah lewat dan belum diterima`, href: "./bse/" });
    if (s.snapshot && s.snapshot < todayStr()) items.push({ sev: "blue", icon: ICON.db, html: `<b>Data BSE kedaluwarsa</b> — snapshot ${fmtDate(s.snapshot)}; belum ada upload terbaru`, href: "./bse/" });
  }
  if (v.staging) {
    const st = v.staging;
    items.push({ sev: "amber", icon: ICON.msg, html: `<b>${fmtNum(st.entries)} entri staging (${fmtNum(st.findings)} temuan)</b> menunggu diproses jadi IR / Master Data`, href: "./staging/" });
  }
  if (!items.length) { el.innerHTML = `<div class="empty">Tidak ada perhatian khusus — semua modul normal.</div>`; return; }
  el.innerHTML = items.map(it =>
    `<div class="att-row" data-href="${it.href}"><span class="att-ico ${it.sev === "red" ? "red" : it.sev === "blue" ? "blue" : ""}">${it.icon}</span><span class="att-t">${it.html}</span><span class="att-go">${ICON.arrow}</span></div>`
  ).join("");
  el.querySelectorAll(".att-row").forEach(r => r.addEventListener("click", () => { location.href = r.dataset.href; }));
}
function srcRow(name, source, snap, records, status, statusCls) {
  return `<tr><td><b>${esc(name)}</b><div class="sub">${esc(source)}</div></td><td>${esc(snap)}</td><td class="num">${records}</td><td><span class="pill ${statusCls}">${esc(status)}</span></td></tr>`;
}
function renderSources(v) {
  const el = $("#srcBody"); if (!el) return;
  const rows = [];
  const sh = v.shutdown;
  if (sh) {
    const s = sh;
    rows.push(srcRow("JSS Shutdown", v.shutdownLive ? "Google Sheet: Shutdown DT2445" : "data.json (snapshot)", s.latestReport ? fmtDate(s.latestReport) : "—", `${fmtNum(s.projects)} shutdown • ${fmtNum(s.jobs)} jobs`, v.shutdownLive ? "Live" : "Snapshot", v.shutdownLive ? "live" : "snap"));
  } else rows.push(srcRow("JSS Shutdown", "data.json", "—", "—", "Tidak tersedia", "na"));
  const ins = v.inspection;
  if (ins) {
    const s = ins;
    rows.push(srcRow("Monitoring Backlog Wheel", s.source || "MASTER_INSPECTION_WHEEL.xlsx", fmtDate(s.snapshot), `${fmtNum(s.orders)} order • ${fmtNum(s.lines)} baris`, v.inspectionLive ? "Live" : "Snapshot", v.inspectionLive ? "live" : "snap"));
  } else rows.push(srcRow("Monitoring Backlog Wheel", "data.json", "—", "—", "Tidak tersedia", "na"));
  if (v.staging) {
    const st = v.staging;
    rows.push(srcRow("Staging Temuan WA", v.stagingTfOk ? "Timeframe Sheet (live) + staging/index.html" : "staging/index.html (statis)", fmtDate(st.latest), `${fmtNum(st.entries)} entri • ${fmtNum(st.findings)} temuan`, v.stagingTfOk ? "Live" : "Snapshot", v.stagingTfOk ? "live" : "snap"));
  } else rows.push(srcRow("Staging Temuan WA", "staging/index.html", "—", "—", "Tidak tersedia", "na"));
  const bse = v.bse;
  if (bse) {
    const s = bse;
    const stale = s.snapshot && s.snapshot < todayStr();
    rows.push(srcRow("Daily Order BSE", s.source || "DAILY_MASTER.xlsx", fmtDate(s.snapshot), `${fmtNum(s.orders)} order • ${fmtNum(s.lines)} baris`, v.bseLive ? "Live" : (stale ? "Snapshot (kedaluwarsa)" : "Snapshot"), v.bseLive ? "live" : "snap"));
  } else rows.push(srcRow("Daily Order BSE", "data.json", "—", "—", "Tidak tersedia", "na"));
  const wo = v.wo;
  if (wo) {
    const s = wo;
    const stale = s.snapshot && s.snapshot < todayStr();
    rows.push(srcRow("Monitoring WO OPEN", s.source || "MASTER_DATA_DASHBOARD.xlsx", fmtDate(s.snapshot), `${fmtNum(s.total)} WO \u2022 ${fmtNum(s.ir)} IR`, stale ? "Snapshot (kedaluwarsa)" : "Snapshot", "snap"));
  } else rows.push(srcRow("Monitoring WO OPEN", "data.json", "—", "—", "Tidak tersedia", "na"));
  el.innerHTML = rows.join("");
  const lu = $("#srcUpdated"); if (lu) lu.textContent = "Diperbarui: " + new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}

/* ---------- Shell ---------- */
function initShell() {
  applyTheme(getTheme());
  $("#collapseBtn").addEventListener("click", () => { $("#app").classList.toggle("collapsed"); setTimeout(resizeCharts, 200); });
  $("#menuBtn").addEventListener("click", () => $("#app").classList.toggle("nav-open"));
  $("#scrim").addEventListener("click", () => $("#app").classList.remove("nav-open"));
  $("#themeBtn").addEventListener("click", toggleTheme);
  $("#refreshBtn").addEventListener("click", async () => {
    const b = $("#refreshBtn"); b.disabled = true;
    await loadLive();
    b.disabled = false;
  });
  const pop = $("#themePop");
  $("#themeSettingsBtn").addEventListener("click", e => { e.stopPropagation(); pop.hidden = !pop.hidden; });
  document.addEventListener("click", e => { if (!pop.hidden && !pop.contains(e.target)) pop.hidden = true; });
  $$(".theme-opt").forEach(b => b.addEventListener("click", () => { applyTheme(b.dataset.themeOpt); pop.hidden = true; }));
  $$(".mod").forEach(m => m.addEventListener("click", e => {
    if (e.target.closest("a,button")) return;
    location.href = m.dataset.href;
  }));
}
initShell();
loadSnapshots().then(() => loadLive());
