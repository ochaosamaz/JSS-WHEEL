/* Procurement & Material Control — Monitoring Orderan Daily BSE (redesign 2026-12-03).
 * Data: data.json snapshot, atau live dari Google Sheet via Apps Script (config.js).
 * SPA hash routing #/overview dst., base URL tetap /bse/. VIEW-ONLY kecuali panel
 * upload PIN-gated di Data Update.
 *
 * ATURAN DATA (dipertahankan verbatim dari parser lama / build_bse.py):
 * - P1: header dicari dinamis (dulu baris 15), data setelah header; 14V: header dicari
 *   dinamis (dulu baris 5). Kolom dipetakan by HEADER NAME (trim + normalisasi case),
 *   BUKAN indeks tetap — pelajaran insiden ACUAX di Inspection.
 * - Join 14V dengan (IR, Stock Code), match pertama menang.
 * - Auto-status per baris: Done Supply kalau ada PO dan (Received or 0)>=(Order or 0)
 *   — TANPA syarat Order>0 — atau PO Outstanding==0, atau CLASS=ACTIVE dan RO=STORES
 *   dan SOH WHS>=Qty; Partial Received kalau 0<Received<Order; Waiting Supply kalau
 *   ada PO tapi Received 0; Waiting RO kalau belum ada PO; No Status kalau baris belum
 *   ada di 14V. PURCHASE AS tidak pernah Done via stok. TIDAK ada status Cancelled:
 *   RO=CANCELLED jatuh ke Waiting RO. PO "0"/RO "0" dianggap kosong.
 * - ETA = PO ETA (kolom BL 14V) kalau ada, kalau tidak PO Promise Date (BK), dilabeli
 *   ETA / Promise. Nilai BL berbentuk teks yyyymmdd (mis. 20260831) ikut diparse.
 * - REMARK hanya tampil di baris Done Supply; baris lain "—" — di SEMUA tampilan.
 * - Per order: status = baris paling tertinggal (No Status paling tertinggal, lalu
 *   Waiting RO, Waiting Supply, Partial Received, Done); Sebagian Done kalau sebagian
 *   baris Done; progress = baris Done / total baris. Order tanpa IR dikelompokkan per
 *   WO+Unit+DESC+date.
 */
let DATA = null, liveOk = false, liveNote = "";
let sessionPin = "", uploadUnlocked = false;
let currentPage = "overview";
const CFG = window.BSE_CONFIG || { APPS_SCRIPT_URL: "" };
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmtRp = n => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n || 0);
const fmtRpM = n => "Rp " + (Math.abs(n) >= 1e9 ? (n / 1e9).toFixed(1).replace(".", ",") + " M" : Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(1).replace(".", ",") + " jt" : Math.round(n).toLocaleString("id-ID"));
const fmtNum = n => (n ?? 0).toLocaleString("id-ID");
const fmtInt = n => Number.isInteger(n) ? String(n) : String(n);
const fmtDate = s => { if (!s) return "—"; const d = new Date(s + "T00:00:00"); if (isNaN(d)) return s; return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }); };
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const ID_MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const monthLabel = k => { if (!k) return "—"; const y = k.slice(0, 4), m = Number(k.slice(5, 7)); return (ID_MONTHS[m - 1] || "") + " " + y; };
const pill = s => `<span class="pill st-${esc(String(s).replace(/ /g, ""))}">${esc(s)}</span>`;
const roDot = ro => ({ "FINALIZED": "green", "STORES": "blue", "PURCHASING": "yellow", "CANCELLED": "red" }[ro] || "grey");
// Pembulatan ala Python round() (banker's rounding) supaya progress % sama persis
// dengan data.json snapshot yang dibuat Python.
function pyRound(n) { const f = Math.floor(n), d = n - f; if (d < 0.5) return f; if (d > 0.5) return f + 1; return f % 2 === 0 ? f : f + 1; }

/* ---------- Tema ---------- */
function getTheme() { try { return localStorage.getItem("bse-theme") || "dark"; } catch (e) { return "dark"; } }
function applyTheme(t) {
  document.documentElement.setAttribute("data-theme", t);
  try { localStorage.setItem("bse-theme", t); } catch (e) { }
  $$(".theme-opt").forEach(b => b.classList.toggle("active", b.dataset.theme === t));
}

/* ---------- ECharts (deep-merge legend/tooltip — pelajaran bug dark mode) ---------- */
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
function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function chartBase() {
  return {
    textStyle: { fontFamily: "Inter, system-ui, sans-serif", color: cssVar("--muted") },
    tooltip: { trigger: "item", backgroundColor: cssVar("--elev"), borderColor: cssVar("--border"), textStyle: { color: cssVar("--text"), fontSize: 12 } },
    legend: { textStyle: { color: cssVar("--text"), fontSize: 11 }, itemWidth: 12, itemHeight: 8 }
  };
}
function renderChart(elId, option, onClick) {
  const el = document.getElementById(elId);
  if (!el) return;
  loadECharts().then(() => {
    if (!el.isConnected) return;
    if (_charts[elId]) _charts[elId].dispose();
    const c = echarts.init(el);
    _charts[elId] = c;
    // Deep-merge legend + tooltip: Object.assign dangkal menimpa legend/tooltip
    // chartBase sepenuhnya kalau chart memberi legend/tooltip sendiri, sehingga
    // warna teks tema (terang di dark mode) hilang dan legend jadi hitam-di-hitam.
    const base = chartBase();
    const merged = Object.assign({}, base, option);
    merged.legend = Object.assign({}, base.legend, option.legend || {});
    merged.legend.textStyle = Object.assign({}, base.legend.textStyle, (option.legend || {}).textStyle || {});
    merged.tooltip = Object.assign({}, base.tooltip, option.tooltip || {});
    merged.tooltip.textStyle = Object.assign({}, base.tooltip.textStyle, (option.tooltip || {}).textStyle || {});
    c.setOption(merged);
    if (onClick) { c.off("click"); c.on("click", onClick); }
  }).catch(() => {
    el.innerHTML = '<div class="chart-empty">Chart tidak dapat dimuat (CDN tidak terjangkau). Data tetap tersedia di tabel &amp; kartu di halaman ini.</div>';
  });
}
function resizeCharts() { Object.values(_charts).forEach(c => { try { c.resize(); } catch (e) { } }); }
window.addEventListener("resize", resizeCharts);

/* ---------- Data: load snapshot lalu live ---------- */
function orders() { return DATA ? DATA.orders : []; }
function allLines() { return orders().flatMap(o => o.lines); }
function lineIsDone(l) { return l.status === "Done Supply" || l.status === "Executed"; }
function lineDone(o) { return o.lines.filter(lineIsDone).length; }
function orderOutstanding(o) {
  const doneVal = o.lines.filter(lineIsDone).reduce((a, l) => a + (l.actPrice || 0), 0);
  return Math.max(0, (o.totalPrice || 0) - doneVal);
}
function totalOutstanding(list) { return (list || orders()).reduce((a, o) => a + orderOutstanding(o), 0); }
function totalValue(list) { return (list || orders()).reduce((a, o) => a + (o.totalPrice || 0), 0); }
function refDate() { return (DATA && DATA.meta && DATA.meta.snapshot) || ""; }

async function loadData() {
  try {
    const res = await fetch("data.json", { cache: "no-store" });
    DATA = await res.json();
  } catch (e) {
    $(".content").insertAdjacentHTML("afterbegin", `<div class="card"><div class="empty">Gagal memuat data.json: ${esc(e.message)}</div></div>`);
    return;
  }
  init();
  await fetchLive();
}
function postToScript(body) {
  return fetch(CFG.APPS_SCRIPT_URL, {
    method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(body)
  }).then(r => r.json());
}
const _sleep = ms => new Promise(res => setTimeout(res, ms));
async function fetchLiveOnce() {
  const r = await fetch(CFG.APPS_SCRIPT_URL + "?action=get", { cache: "no-store" });
  const live = await r.json();
  return (live && live.ok && live.data && Array.isArray(live.data.orders)) ? live.data : null;
}
async function fetchLive() {
  if (!CFG.APPS_SCRIPT_URL) return false;
  // Payload live besar (MB-an) — koneksi HP gampang putus di tengah,
  // jadi coba sampai 3x sebelum nyerah ke snapshot data.json.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const liveData = await fetchLiveOnce();
      if (liveData) {
        DATA = liveData;
        liveOk = true;
        liveNote = "Live sync aktif: data dibaca dari Google Sheet.";
        renderAll(); refreshUploadPanel();
        return true;
      }
      liveNote = "Apps Script merespons tapi data live tidak tersedia — menampilkan snapshot data.json.";
      refreshUploadPanel();
      return false;
    } catch (e) {
      if (attempt < 2) await _sleep(1500 * (attempt + 1));
    }
  }
  liveNote = "Live sync belum aktif / Apps Script tidak merespons — menampilkan snapshot data.json.";
  refreshUploadPanel();
  return false;
}
async function checkUploadLanded(sentAt, orders, lines) {
  // Dipakai kalau koneksi putus pas nunggu respons upload: server menyimpan
  // uploadedAt dari client apa adanya, jadi cocokkan itu dengan data live
  // (fallback: jumlah order/baris sama persis). GET-nya berat, coba 3x.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const liveData = await fetchLiveOnce();
      const m = liveData && liveData.meta ? liveData.meta : {};
      if (m.uploadedAt === sentAt) return m;
      if (m.orders === orders && m.rows === lines) return m;
      return null; // server merespons, tapi datanya bukan upload barusan
    } catch (e) {
      if (attempt < 2) await _sleep(2000 * (attempt + 1));
    }
  }
  return null;
}

/* ---------- Filter global ---------- */
const F = { q: "", unit: "", brand: "", status: "", po: "", cls: "", eta: "", month: "", week: "", from: "", to: "" };
const STAGES = [
  { k: "Waiting RO", color: "#38BDF8", tip: "Belum ada PO. RO masih diproses (STORES / PURCHASING) atau belum dibuat." },
  { k: "Waiting Supply", color: "#F59E0B", tip: "Sudah ada PO, tapi belum ada barang yang diterima (Received 0)." },
  { k: "Partial Received", color: "#2DD4BF", tip: "PO sudah diterima sebagian (0 < Received < Order)." },
  { k: "Sebagian Done", color: "#A78BFA", tip: "Sebagian baris part sudah Done Supply, sebagian belum." },
  { k: "Done Supply", color: "#22C55E", tip: "Semua baris part sudah Done Supply / Executed." },
  { k: "No Status", color: "#64748B", tip: "Baris belum ada di 14V — bukan tanpa IR/PO/Cancelled, melainkan belum terikat ke data 14V." }
];
const STAGE_COLOR = Object.fromEntries(STAGES.map(s => [s.k, s.color]));
const ETA_BUCKETS = [
  { k: "today", label: "ETA Hari Ini" },
  { k: "next7", label: "ETA 7 Hari ke Depan" },
  { k: "next30", label: "ETA 30 Hari ke Depan" },
  { k: "overdue", label: "Overdue (terkonfirmasi)" },
  { k: "noeta", label: "PO Tanpa ETA" }
];
function daysBetween(a, b) {
  const da = new Date(a + "T00:00:00Z"), db = new Date(b + "T00:00:00Z");
  return Math.round((db - da) / 86400000);
}
// Bucket ETA per baris. Hanya baris ber-PO yang masuk bucket; baris Done penuh
// tidak pernah overdue. Baris tanpa PO tidak punya ETA (bukan "tanpa ETA").
function lineEtaBucket(l) {
  if (!l.po || l.po === "0") return "";
  if (!l.etaDate) return "noeta";
  if (lineIsDone(l)) return "received";
  const ref = refDate(); if (!ref) return "";
  const d = daysBetween(ref, l.etaDate);
  if (d < 0) return "overdue";
  if (d === 0) return "today";
  if (d <= 7) return "next7";
  if (d <= 30) return "next30";
  return "later";
}
function filteredOrders() {
  const q = F.q.trim().toLowerCase();
  return orders().filter(o => {
    if (F.unit && o.unit !== F.unit) return false;
    if (F.brand && o.brand !== F.brand) return false;
    if (F.status && o.status !== F.status) return false;
    if (F.po === "sudah" && !o.po) return false;
    if (F.po === "belum" && o.po) return false;
    if (F.po === "selesai" && o.poState !== "done") return false;
    if (F.po === "sebagian" && o.poState !== "partial") return false;
    if (F.cls && !o.lines.some(l => F.cls === "tanpa" ? !l.class : l.class === F.cls)) return false;
    if (F.eta && !o.lines.some(l => lineEtaBucket(l) === F.eta)) return false;
    if (F.month && (!o.date || o.date.slice(0, 7) !== F.month)) return false;
    if (F.week && String(o.week) !== F.week) return false;
    if (F.from && (!o.date || o.date < F.from)) return false;
    if (F.to && (!o.date || o.date > F.to)) return false;
    if (q) {
      const hay = [o.ir, o.wo, o.unit, o.desc, o.model, o.brand, o.status, o.po, (o.pos || []).join(" "),
        ...o.lines.map(l => [l.pn, l.pnDesc, l.stock, l.po, l.supplier].join(" "))].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
function filteredLines() { return filteredOrders().flatMap(o => o.lines); }
function hasActiveFilter() { return Object.values(F).some(v => v !== ""); }
function resetFilters() { Object.keys(F).forEach(k => F[k] = ""); syncFilterInputs(); }

/* ---------- Agregasi dinamis (dihitung dari order, bukan dari meta) ---------- */
function monthlyAgg(list) {
  const m = {};
  (list || orders()).forEach(o => { if (!o.date) return; const k = o.date.slice(0, 7); m[k] = (m[k] || 0) + 1; });
  return Object.keys(m).sort().map(k => ({ key: k, label: monthLabel(k), findings: m[k] }));
}
function weeklyAgg(list) {
  const m = {}, wm = {};
  (list || orders()).forEach(o => {
    if (!o.date || !o.week) return;
    const w = String(o.week); m[w] = (m[w] || 0) + 1;
    const mo = o.date.slice(0, 7); wm[w] = wm[w] || {}; wm[w][mo] = (wm[w][mo] || 0) + 1;
  });
  return Object.keys(m).sort((a, b) => Number(a) - Number(b)).map(w => {
    let mk = "", best = 0;
    Object.entries(wm[w] || {}).forEach(([mo, n]) => { if (n > best) { best = n; mk = mo; } });
    return { week: Number(w), findings: m[w], month: mk };
  });
}
function dailyAgg(list) {
  const m = {};
  (list || orders()).forEach(o => { if (!o.date) return; m[o.date] = (m[o.date] || 0) + 1; });
  return Object.keys(m).sort().map(d => ({ date: d, findings: m[d] }));
}
function etaCounts(list) {
  const lines = (list || orders()).flatMap(o => o.lines);
  const c = { today: 0, next7: 0, next30: 0, overdue: 0, noeta: 0, later: 0, received: 0, withEta: 0 };
  lines.forEach(l => {
    const b = lineEtaBucket(l);
    if (!b) return;
    if (b === "received") { c.received++; return; }
    c[b] = (c[b] || 0) + 1;
    if (l.etaDate) c.withEta++;
  });
  return c;
}

/* ---------- Router ---------- */
const ROUTES = {
  overview: { title: "Overview", crumb: "Operations Overview / Daily Order BSE" },
  pipeline: { title: "Order Pipeline", crumb: "Operations Overview / Order Pipeline" },
  analytics: { title: "Order Analytics", crumb: "Operations Overview / Order Analytics" },
  procurement: { title: "Procurement & PO", crumb: "Operations Overview / Procurement & PO" },
  supply: { title: "Material Supply", crumb: "Operations Overview / Material Supply" },
  eta: { title: "ETA / Promise", crumb: "Operations Overview / ETA & Promise" },
  master: { title: "Master Data", crumb: "Data Management / Master Data" },
  update: { title: "Data Update", crumb: "Data Management / Data Update" },
  theme: { title: "Theme Settings", crumb: "System / Theme Settings" }
};
function currentRoute() {
  const h = (location.hash || "").replace(/^#\/?/, "");
  const [path, qs] = h.split("?");
  const route = ROUTES[path] ? path : "overview";
  return { route, params: new URLSearchParams(qs || "") };
}
function go(route, params) {
  location.hash = "#/" + route + (params ? "?" + new URLSearchParams(params).toString() : "");
}
function goMaster(params) { go("master", params); }
function renderCurrent() {
  if (!DATA) return;
  updateSyncUI();
  const { route, params } = currentRoute();
  currentPage = route;
  $$(".page").forEach(p => { p.hidden = p.dataset.page !== route; });
  $$(".nav-item[data-route]").forEach(a => a.classList.toggle("active", a.dataset.route === route));
  $("#pageTitle").textContent = ROUTES[route].title;
  $("#crumbs").textContent = ROUTES[route].crumb;
  $("#app").classList.remove("nav-open");
  $("#filterCard").style.display = (route === "update" || route === "theme") ? "none" : "";
  if (route === "overview") renderOverview();
  else if (route === "pipeline") renderPipeline();
  else if (route === "analytics") renderAnalytics();
  else if (route === "procurement") renderProcurement();
  else if (route === "supply") renderSupply();
  else if (route === "eta") renderEta();
  else if (route === "master") { applyMasterParams(params); renderMaster(); }
  else if (route === "update") { renderDsInfo(); refreshUploadPanel(); }
  else if (route === "theme") applyTheme(getTheme());
  renderFilterBar();
  resizeCharts();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", renderCurrent);
function renderAll() {
  fillSelects();
  renderCurrent();
}
function updateSyncUI() {
  const dot = $("#syncDot"), txt = $("#syncText"), lu = $("#lastUpdate"), mini = $("#syncMini");
  const m = DATA && DATA.meta ? DATA.meta : {};
  const when = m.uploadedAt || m.snapshot || "";
  const label = when.length > 10 ? when.slice(0, 10) : when;
  if (liveOk) {
    if (dot) dot.className = "sync-dot live";
    if (txt) txt.textContent = "Live: " + (m.rows || 0).toLocaleString("id-ID") + " baris • " + (m.orders || 0) + " order";
    if (mini) mini.textContent = "Live sync aktif — Google Sheet";
  } else {
    if (dot) dot.className = "sync-dot snap";
    if (txt) txt.textContent = "Snapshot: " + (m.rows || 0).toLocaleString("id-ID") + " baris • " + (m.orders || 0) + " order";
    if (mini) mini.textContent = "Snapshot data.json — live belum terverifikasi";
  }
  if (lu) lu.textContent = "Terakhir update: " + fmtDate(label) + (m.source ? " • " + m.source : "");
  const fm = $("#footMeta");
  if (fm) fm.textContent = "Snapshot " + fmtDate(m.snapshot || "") + " • " + (m.source || "") + " • " + (m.rows || 0).toLocaleString("id-ID") + " baris • " + (m.orders || 0) + " order";
}

/* ---------- Filter toolbar ---------- */
function fillSelects() {
  const os = orders();
  const units = [...new Set(os.map(o => o.unit).filter(Boolean))].sort();
  const brands = [...new Set(os.map(o => o.brand).filter(Boolean))].sort();
  const months = monthlyAgg(os);
  const weeks = weeklyAgg(os);
  $("#fUnit").innerHTML = `<option value="">Semua Unit</option>` + units.map(u => `<option>${esc(u)}</option>`).join("");
  $("#fBrand").innerHTML = `<option value="">Semua Brand</option>` + brands.map(b => `<option>${esc(b)}</option>`).join("");
  $("#fMonth").innerHTML = `<option value="">Semua Bulan</option>` + months.map(m => `<option value="${m.key}">${m.label} (${m.findings})</option>`).join("");
  $("#fWeek").innerHTML = `<option value="">Semua Minggu</option>` + weeks.map(w => `<option value="${w.week}">Week ${w.week} (${w.findings})</option>`).join("");
  syncFilterInputs();
}
function syncFilterInputs() {
  const set = (id, v) => { const el = $(id); if (el && el.value !== v) el.value = v; };
  set("#fQ", F.q); set("#fUnit", F.unit); set("#fBrand", F.brand); set("#fStatus", F.status);
  set("#fPo", F.po); set("#fClass", F.cls); set("#fEta", F.eta); set("#fMonth", F.month);
  set("#fWeek", F.week); set("#fFrom", F.from); set("#fTo", F.to);
  const gs = $("#globalSearch"); if (gs && gs.value !== F.q) gs.value = F.q;
}
function renderFilterBar() {
  const list = filteredOrders(), lines = list.flatMap(o => o.lines);
  const totalO = orders().length, totalL = allLines().length;
  const fc = $("#filterCount");
  if (fc) fc.textContent = hasActiveFilter()
    ? `Terfilter: ${fmtNum(list.length)} order / ${fmtNum(lines.length)} baris (dari ${fmtNum(totalO)} order / ${fmtNum(totalL)} baris)`
    : `${fmtNum(totalO)} order / ${fmtNum(totalL)} baris`;
  const chips = [];
  const add = (label, key) => chips.push(`<button class="chip" data-clear="${key}" type="button">${esc(label)} ✕</button>`);
  if (F.q) add(`Cari: ${F.q}`, "q");
  if (F.unit) add(`Unit: ${F.unit}`, "unit");
  if (F.brand) add(`Brand: ${F.brand}`, "brand");
  if (F.status) add(`Status: ${F.status}`, "status");
  if (F.po) add(`PO: ${$("#fPo").selectedOptions[0] ? $("#fPo").selectedOptions[0].textContent : F.po}`, "po");
  if (F.cls) add(`Class: ${F.cls}`, "cls");
  if (F.eta) add(`ETA: ${(ETA_BUCKETS.find(b => b.k === F.eta) || {}).label || F.eta}`, "eta");
  if (F.month) add(`Bulan: ${monthLabel(F.month)}`, "month");
  if (F.week) add(`Week ${F.week}`, "week");
  if (F.from) add(`Dari: ${F.from}`, "from");
  if (F.to) add(`Sampai: ${F.to}`, "to");
  $("#activeChips").innerHTML = chips.join("") || `<span class="note">Tidak ada filter aktif — menampilkan semua data.</span>`;
  $$("#activeChips [data-clear]").forEach(b => b.addEventListener("click", () => {
    F[b.dataset.clear] = ""; syncFilterInputs(); renderCurrent();
  }));
}
function bindFilterInputs() {
  let deb = null;
  const debouncedRender = () => { clearTimeout(deb); deb = setTimeout(renderCurrent, 250); };
  const map = { fQ: "q", fUnit: "unit", fBrand: "brand", fStatus: "status", fPo: "po", fClass: "cls", fEta: "eta", fMonth: "month", fWeek: "week", fFrom: "from", fTo: "to" };
  Object.entries(map).forEach(([id, key]) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (key === "q") el.addEventListener("input", () => { F[key] = el.value; debouncedRender(); });
    else el.addEventListener("input", () => { F[key] = el.value; renderCurrent(); });
  });
  $("#globalSearch").addEventListener("input", e => { F.q = e.target.value; syncFilterInputs(); debouncedRender(); });
  $("#resetFilters").addEventListener("click", () => { resetFilters(); renderCurrent(); });
}

/* ---------- Overview ---------- */
function renderOverview() {
  renderKpis();
  renderPipeOverview();
  renderPoDonut();
  renderOutSummary();
  renderMonthChart("chMonth");
  renderWeekChart("chWeek");
  renderDailyChart("chDaily");
  renderStatusDist("chStatusDist");
  renderExceptions();
  renderSupplySummary();
  renderEtaSummary();
  renderExplorer();
}
function renderKpis() {
  const m = DATA.meta || {};
  const list = filteredOrders(), lines = list.flatMap(o => o.lines);
  const totalO = orders().length, totalL = allLines().length;
  const doneLines = lines.filter(lineIsDone).length;
  const belumPO = list.filter(o => !o.po).length;
  const out = totalOutstanding(list), tot = totalValue(list);
  const irs = new Set(lines.map(l => l.ir).filter(Boolean)).size;
  const wos = new Set(lines.map(l => l.wo).filter(Boolean)).size;
  const scoped = hasActiveFilter();
  const cards = [
    { k: "orders", l: "Total Order", v: fmtNum(list.length), s: scoped ? `dari ${fmtNum(totalO)} order` : "order", fn: () => { resetFilters(); goMaster(); } },
    { k: "ir", l: "Total IR", v: fmtNum(irs), s: scoped ? `dari ${fmtNum(m.totalIR || 0)} IR unik` : "IR unik (setelah dirapikan)", fn: () => { resetFilters(); goMaster(); } },
    { k: "wo", l: "Total WO", v: fmtNum(wos), s: scoped ? `dari ${fmtNum(m.totalFinding || 0)} WO distinct` : "WO distinct", fn: () => { resetFilters(); goMaster(); } },
    { k: "rowdone", l: "Row Completion", v: pct(doneLines, lines.length) + "%", s: `${fmtNum(doneLines)} / ${fmtNum(lines.length)} baris Done`, fn: () => { resetFilters(); masterView = "row"; goMaster(); } },
    { k: "nopo", l: "Orders Without PO", v: fmtNum(belumPO), s: scoped ? `dari ${fmtNum(orders().filter(o => !o.po).length)} order tanpa PO` : "order tanpa PO", fn: () => { F.po = "belum"; F.status = ""; syncFilterInputs(); goMaster(); } },
    { k: "out", l: "Outstanding Value", v: fmtRpM(out), s: `dari total ${fmtRpM(tot)}`, fn: () => { go("procurement"); } }
  ];
  $("#kpis").innerHTML = cards.map(c =>
    `<button class="kpi" data-k="${c.k}" type="button"><div class="l">${c.l}</div><div class="v">${c.v}</div><div class="s">${esc(c.s)}</div></button>`).join("");
  $$("#kpis .kpi").forEach(b => b.addEventListener("click", () => {
    const c = cards.find(x => x.k === b.dataset.k); if (c) c.fn();
  }));
}
function pipeCounts(list) {
  const counts = {};
  (list || orders()).forEach(o => counts[o.status] = (counts[o.status] || 0) + 1);
  return counts;
}
function renderPipeOverview() {
  const list = filteredOrders(), counts = pipeCounts(list), total = list.length || 1;
  renderChart("chPipe", {
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
    grid: { left: 8, right: 8, top: 26, bottom: 8, containLabel: true },
    xAxis: { type: "category", data: STAGES.map(s => s.k), axisLabel: { color: cssVar("--muted"), fontSize: 10, interval: 0, rotate: 18 } },
    yAxis: { type: "value", axisLabel: { color: cssVar("--muted") }, splitLine: { lineStyle: { color: cssVar("--border") } } },
    series: [{
      type: "bar", barWidth: "62%",
      data: STAGES.map(s => ({ value: counts[s.k] || 0, itemStyle: { color: s.color } })),
      label: { show: true, position: "top", color: cssVar("--text"), fontWeight: 700, fontSize: 12 }
    }]
  }, p => {
    const st = STAGES[p.dataIndex] && STAGES[p.dataIndex].k;
    if (!st) return;
    F.status = F.status === st ? "" : st; syncFilterInputs(); goMaster();
  });
  $("#pipeCards").innerHTML = STAGES.map(s =>
    `<button class="pipe-card ${F.status === s.k ? "active" : ""}" data-s="${esc(s.k)}" type="button" title="${esc(s.tip)}">
      <div class="n">${counts[s.k] || 0}</div><div class="t">${esc(s.k)}</div>
      <div class="p" style="color:${s.color}">${pct(counts[s.k] || 0, total)}%</div>
    </button>`).join("");
  $$("#pipeCards .pipe-card").forEach(b => b.addEventListener("click", () => {
    F.status = F.status === b.dataset.s ? "" : b.dataset.s; syncFilterInputs(); goMaster();
  }));
}
function renderPoDonut() {
  const list = filteredOrders();
  const sudah = list.filter(o => o.po).length, belum = list.length - sudah;
  const tot = list.length || 1;
  renderChart("chPoDonut", {
    tooltip: { trigger: "item", formatter: p => `${p.name}: ${p.value} order (${p.percent}%)` },
    legend: {
      bottom: 0, icon: "circle", itemWidth: 8, itemHeight: 8, itemGap: 10,
      formatter: n => {
        const v = n === "Sudah PO" ? sudah : belum;
        return `${n} — ${pct(v, tot)}% (${fmtNum(v)})`;
      }
    },
    title: { text: pct(sudah, tot) + "%", subtext: "Sudah PO", left: "center", top: "38%", textStyle: { color: cssVar("--text"), fontSize: 26, fontWeight: 800 }, subtextStyle: { color: cssVar("--muted"), fontSize: 12 } },
    series: [{
      type: "pie", radius: ["62%", "82%"], center: ["50%", "44%"], avoidLabelOverlap: true,
      label: { show: false },
      data: [
        { name: "Sudah PO", value: sudah, itemStyle: { color: "#8B5CF6" } },
        { name: "Belum PO", value: belum, itemStyle: { color: "#F59E0B" } }
      ]
    }]
  });
  $("#poDonutNote").textContent = `${fmtNum(sudah)} dari ${fmtNum(list.length)} order sudah PO • ${fmtNum(belum)} belum PO • PO Selesai: ${fmtNum(list.filter(o => o.poState === "done").length)} order • PO Sebagian: ${fmtNum(list.filter(o => o.poState === "partial").length)} order.`;
}
function renderOutSummary() {
  const list = filteredOrders();
  const tot = totalValue(list), out = totalOutstanding(list), done = Math.max(0, tot - out);
  $("#outSummary").innerHTML = `
    <div class="ach-row"><div>Total Value</div><div class="pct">${fmtRpM(tot)}</div></div>
    <div class="ach-row"><div>Outstanding (belum supply)</div><div class="pct" style="color:var(--brand2)">${fmtRpM(out)}</div></div>
    <div class="ach-row"><div>Sudah Supply (nilai baris Done)</div><div class="pct" style="color:var(--green)">${fmtRpM(done)}</div></div>
    <div class="ach-row"><div>Outstanding</div><div class="pct">${pct(out, tot)}% dari total</div></div>
    <div class="progress" style="margin-top:10px"><i style="width:${pct(out, tot)}%;background:var(--brand)"></i></div>
    <div class="note" style="margin-top:8px">Outstanding = total nilai order − nilai baris Done Supply. Ini ringkasan finansial — berbeda dari Row Completion (baris Done / total baris).</div>`;
}
function renderMonthChart(elId, full) {
  const months = monthlyAgg(filteredOrders());
  renderChart(elId, {
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
    grid: { left: 8, right: 8, top: 26, bottom: 8, containLabel: true },
    xAxis: { type: "category", data: months.map(m => m.label), axisLabel: { color: cssVar("--muted"), fontSize: 11 } },
    yAxis: { type: "value", axisLabel: { color: cssVar("--muted") }, splitLine: { lineStyle: { color: cssVar("--border") } } },
    series: [{
      type: "bar", barWidth: "55%",
      data: months.map(m => ({ value: m.findings, itemStyle: { color: "#8B5CF6" } })),
      label: { show: true, position: "top", color: cssVar("--text"), fontWeight: 700, fontSize: 12 }
    }]
  }, p => {
    const mo = months[p.dataIndex]; if (!mo) return;
    F.month = F.month === mo.key ? "" : mo.key; F.week = ""; syncFilterInputs(); goMaster();
  });
}
function renderWeekChart(elId) {
  const weeks = weeklyAgg(filteredOrders());
  renderChart(elId, {
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
    grid: { left: 8, right: 8, top: 26, bottom: 8, containLabel: true },
    xAxis: { type: "category", data: weeks.map(w => "W" + w.week), axisLabel: { color: cssVar("--muted"), fontSize: 11 } },
    yAxis: { type: "value", axisLabel: { color: cssVar("--muted") }, splitLine: { lineStyle: { color: cssVar("--border") } } },
    series: [{
      type: "bar", barWidth: "55%",
      data: weeks.map(w => ({ value: w.findings, itemStyle: { color: "#38BDF8" } })),
      label: { show: true, position: "top", color: cssVar("--text"), fontWeight: 700, fontSize: 11, hideOverlap: true }
    }]
  }, p => {
    const w = weeks[p.dataIndex]; if (!w) return;
    F.week = F.week === String(w.week) ? "" : String(w.week); F.month = ""; syncFilterInputs(); goMaster();
  });
}
function renderDailyChart(elId) {
  const days = dailyAgg(filteredOrders());
  renderChart(elId, {
    tooltip: { trigger: "axis" },
    grid: { left: 8, right: 8, top: 26, bottom: 8, containLabel: true },
    xAxis: { type: "category", data: days.map(d => d.date.slice(5)), axisLabel: { color: cssVar("--muted"), fontSize: 10, interval: Math.ceil(days.length / 12) } },
    yAxis: { type: "value", axisLabel: { color: cssVar("--muted") }, splitLine: { lineStyle: { color: cssVar("--border") } } },
    series: [{
      type: "line", smooth: true, symbol: "circle", symbolSize: 5,
      data: days.map(d => d.findings), itemStyle: { color: "#8B5CF6" }, lineStyle: { color: "#8B5CF6" },
      label: { show: true, position: "top", color: cssVar("--text"), fontSize: 10, hideOverlap: true }
    }]
  });
}
function renderStatusDist(elId) {
  const list = filteredOrders(), counts = pipeCounts(list), total = list.length || 1;
  renderChart(elId, {
    tooltip: { trigger: "item", formatter: p => `${p.name}: ${p.value} order (${p.percent}%)` },
    legend: {
      bottom: 0, icon: "circle", itemWidth: 8, itemHeight: 8, itemGap: 10,
      formatter: n => { const v = counts[n] || 0; return `${n} — ${pct(v, total)}% (${fmtNum(v)})`; }
    },
    title: { text: fmtNum(list.length), subtext: "order", left: "center", top: "38%", textStyle: { color: cssVar("--text"), fontSize: 24, fontWeight: 800 }, subtextStyle: { color: cssVar("--muted"), fontSize: 12 } },
    series: [{
      type: "pie", radius: ["62%", "82%"], center: ["50%", "44%"],
      label: { show: false },
      data: STAGES.map(s => ({ name: s.k, value: counts[s.k] || 0, itemStyle: { color: s.color } }))
    }]
  }, p => {
    F.status = F.status === p.name ? "" : p.name; syncFilterInputs(); goMaster();
  });
}
function renderExceptions() {
  const list = filteredOrders(), lines = list.flatMap(o => o.lines);
  const ec = etaCounts(list);
  const noStatus = list.filter(o => o.status === "No Status").length;
  const tanpaPO = list.filter(o => !o.po).length;
  const waitRO = list.filter(o => o.status === "Waiting RO").length;
  const waitSup = list.filter(o => o.status === "Waiting Supply").length;
  const partial = list.filter(o => o.status === "Partial Received").length;
  const rows = [
    { t: "Order tanpa PO", s: "Belum ada PO di 14V — perlu proses RO/procurement", n: tanpaPO, cls: "amber", f: () => { F.po = "belum"; F.status = ""; syncFilterInputs(); goMaster(); } },
    { t: "No Status di 14V", s: "Data hilang: baris belum ada di 14V — bukan delay, melainkan belum terikat", n: noStatus, cls: "grey", f: () => { F.status = "No Status"; syncFilterInputs(); goMaster(); } },
    { t: "Waiting RO", s: "Menunggu RO — belum ada PO", n: waitRO, cls: "amber", f: () => { F.status = "Waiting RO"; syncFilterInputs(); goMaster(); } },
    { t: "Waiting Supply", s: "Sudah PO, Received masih 0", n: waitSup, cls: "amber", f: () => { F.status = "Waiting Supply"; syncFilterInputs(); goMaster(); } },
    { t: "Partial Received", s: "PO diterima sebagian (0 < Received < Order)", n: partial, cls: "amber", f: () => { F.status = "Partial Received"; syncFilterInputs(); goMaster(); } },
    { t: "Overdue ETA (terkonfirmasi)", s: `ETA/Promise sebelum snapshot ${fmtDate(refDate())} dan belum Done Supply`, n: ec.overdue, cls: "red", f: () => { F.eta = "overdue"; syncFilterInputs(); go("eta"); } },
    { t: "PO tanpa ETA", s: "Data hilang: ada PO tapi tanpa ETA maupun Promise Date", n: ec.noeta, cls: "grey", f: () => { F.eta = "noeta"; syncFilterInputs(); go("eta"); } }
  ];
  $("#exceptions").innerHTML = rows.map((r, i) =>
    `<div class="exc-row" data-i="${i}"><div><div class="exc-t">${esc(r.t)}</div><div class="exc-s">${esc(r.s)}</div></div><div class="exc-n ${r.cls}">${fmtNum(r.n)}</div></div>`).join("");
  $$("#exceptions .exc-row").forEach(el => el.addEventListener("click", () => rows[Number(el.dataset.i)].f()));
}
function renderSupplySummary() {
  const lines = filteredLines();
  const done = lines.filter(lineIsDone).length;
  const partial = lines.filter(l => l.status === "Partial Received").length;
  const distinctPn = new Set(lines.map(l => l.pn).filter(Boolean)).size;
  $("#supplySummary").innerHTML = `
    <div class="ach-row"><div>Total baris material</div><div class="pct">${fmtNum(lines.length)}</div></div>
    <div class="ach-row"><div>Baris Done Supply</div><div class="pct" style="color:var(--green)">${fmtNum(done)} (${pct(done, lines.length)}%)</div></div>
    <div class="ach-row"><div>Baris belum Done</div><div class="pct">${fmtNum(lines.length - done)}</div></div>
    <div class="ach-row"><div>Baris Partial Received</div><div class="pct">${fmtNum(partial)}</div></div>
    <div class="ach-row"><div>Part (PN) distinct</div><div class="pct">${fmtNum(distinctPn)}</div></div>
    <div class="progress" style="margin-top:10px"><i style="width:${pct(done, lines.length)}%"></i></div>
    <div class="note" style="margin-top:8px">Qty required / received / remaining ditampilkan per baris di tabel Material — satuan tiap part dapat berbeda sehingga qty tidak dijumlahkan lintas part.</div>`;
}
function renderEtaSummary() {
  const ec = etaCounts(filteredOrders());
  const ref = refDate();
  $("#etaSummary").innerHTML = `
    <div class="ach-row"><div>ETA hari ini (${fmtDate(ref)})</div><div class="pct">${fmtNum(ec.today)}</div></div>
    <div class="ach-row"><div>ETA 7 hari ke depan</div><div class="pct">${fmtNum(ec.next7)}</div></div>
    <div class="ach-row"><div>ETA 30 hari ke depan</div><div class="pct">${fmtNum(ec.next30)}</div></div>
    <div class="ach-row"><div><b style="color:var(--red)">Overdue (terkonfirmasi)</b></div><div class="pct" style="color:var(--red)">${fmtNum(ec.overdue)}</div></div>
    <div class="ach-row"><div>PO tanpa ETA</div><div class="pct">${fmtNum(ec.noeta)}</div></div>
    <div class="ach-row"><div>Sudah diterima (punya ETA)</div><div class="pct" style="color:var(--green)">${fmtNum(ec.received)}</div></div>
    <div class="note" style="margin-top:8px">Overdue = ETA/Promise sebelum ${fmtDate(ref)} dan belum Done Supply. Baris Done penuh tidak pernah ditandai overdue.</div>`;
}
function renderExplorer() {
  const list = filteredOrders().slice().sort((a, b) => (b.date || "").localeCompare(a.date || "")).slice(0, 10);
  $("#explorerTbl").innerHTML = `<thead><tr><th>Order</th><th>Unit</th><th>WO</th><th>PO</th><th>Status</th><th class="num">Baris Done</th><th class="num">Outstanding</th><th>ETA / Promise</th></tr></thead><tbody>` +
    list.map(o => `<tr data-key="${esc(o.key)}">
      <td><b>${esc(o.ir ? "IR " + o.ir : "Order")}</b><div class="sub">${esc(o.desc || "")}</div></td>
      <td>${esc(o.unit)}</td><td>${esc(o.wo || "—")}</td>
      <td>${o.po ? esc(o.po) : "Belum PO"}</td><td>${pill(o.status)}</td>
      <td class="num">${o.done}/${o.totalLines}</td><td class="num">${fmtRpM(orderOutstanding(o))}</td>
      <td>${o.etaDate ? esc(fmtDate(o.etaDate) + " (" + o.etaLabel + ")") : "—"}</td></tr>`).join("") + `</tbody>`;
  $$("#explorerTbl tbody tr").forEach(tr => tr.addEventListener("click", () => openDrawer(tr.dataset.key)));
}

/* ---------- Pipeline page ---------- */
let pipePage = 1, pipePer = 25;
function renderPipeline() {
  const list = filteredOrders(), counts = pipeCounts(list), total = list.length || 1;
  renderChart("chPipeFull", {
    tooltip: { trigger: "item", formatter: p => `${p.seriesName}: ${p.value} order (${pct(p.value, total)}%)` },
    legend: {
      bottom: 0, icon: "circle", itemWidth: 8, itemHeight: 8, itemGap: 10,
      formatter: n => { const v = counts[n] || 0; return `${n} — ${pct(v, total)}% (${fmtNum(v)})`; }
    },
    grid: { left: 8, right: 8, top: 20, bottom: 40, containLabel: true },
    xAxis: { type: "value", max: total, axisLabel: { color: cssVar("--muted") }, splitLine: { lineStyle: { color: cssVar("--border") } } },
    yAxis: { type: "category", data: ["Order"], axisLabel: { color: cssVar("--muted") } },
    series: STAGES.map(s => ({
      name: s.k, type: "bar", stack: "total", barWidth: 34,
      data: [counts[s.k] || 0], itemStyle: { color: s.color },
      label: { show: true, position: "inside", color: "#fff", fontWeight: 700, fontSize: 11, formatter: p => p.value > 12 ? p.value : "" },
      emphasis: { focus: "series" }
    }))
  }, p => {
    F.status = F.status === p.seriesName ? "" : p.seriesName; syncFilterInputs(); renderCurrent();
  });
  $("#stageDefs").innerHTML = STAGES.map(s =>
    `<div class="ach-row"><div><span class="dot" style="background:${s.color}"></span><b>${esc(s.k)}</b><br><span class="note">${esc(s.tip)}</span></div><div class="pct">${counts[s.k] || 0}</div></div>`).join("") +
    `<div class="note" style="margin-top:8px">Total ${fmtNum(list.length)} order. Tidak ada status Cancelled di modul ini — baris RO=CANCELLED jatuh ke Waiting RO.</div>`;
  const shown = F.status ? list.filter(o => o.status === F.status) : list;
  $("#pipeTblTitle").textContent = F.status ? `Order — ${F.status} (${fmtNum(shown.length)})` : `Semua Order (${fmtNum(shown.length)})`;
  const pages = Math.max(1, Math.ceil(shown.length / pipePer));
  if (pipePage > pages) pipePage = pages;
  const page = shown.slice((pipePage - 1) * pipePer, pipePage * pipePer);
  $("#pipeTbl").innerHTML = orderTableHead() + "<tbody>" + page.map(orderRowHtml).join("") + "</tbody>";
  $("#pipePager").innerHTML = pagerHtml(pipePage, pages, shown.length, pipePer, "pipe");
  bindPager("pipe", v => { pipePage = v; renderPipeline(); }, v => { pipePer = v; pipePage = 1; renderPipeline(); });
  bindOrderRows("#pipeTbl");
}
function orderTableHead() {
  return `<thead><tr><th>Order</th><th>Unit</th><th>WO</th><th>PO</th><th>Status</th><th class="num">Baris Done</th><th class="num">Progress</th><th class="num">Outstanding</th><th>ETA / Promise</th><th></th></tr></thead>`;
}
function orderRowHtml(o) {
  return `<tr data-key="${esc(o.key)}">
    <td><b>${esc(o.ir ? "IR " + o.ir : "Order")}</b><div class="sub">${esc(o.desc || "")}</div></td>
    <td>${esc(o.unit)}</td><td>${esc(o.wo || "—")}</td>
    <td>${o.po ? esc(o.pos.join(", ")) : "Belum PO"}</td><td>${pill(o.status)}</td>
    <td class="num">${o.done}/${o.totalLines}</td><td class="num">${o.progress}%</td>
    <td class="num">${fmtRpM(orderOutstanding(o))}</td>
    <td>${o.etaDate ? esc(fmtDate(o.etaDate) + " (" + o.etaLabel + ")") : "—"}</td>
    <td><button class="chip" data-open="${esc(o.key)}" type="button">Detail ›</button></td></tr>`;
}
function bindOrderRows(sel) {
  $$(sel + " tbody tr").forEach(tr => tr.addEventListener("click", e => {
    if (e.target.closest("[data-open]")) { openDrawer(e.target.closest("[data-open]").dataset.open); return; }
    openDrawer(tr.dataset.key);
  }));
}
function pagerHtml(page, pages, total, per, ns) {
  return `<span>Halaman ${page} / ${pages} • ${fmtNum(total)} baris</span>
    <button class="chip pg-btn" data-pg="${ns}" data-v="${page - 1}" type="button" ${page <= 1 ? "disabled" : ""}>‹ Sebelumnya</button>
    <button class="chip pg-btn" data-pg="${ns}" data-v="${page + 1}" type="button" ${page >= pages ? "disabled" : ""}>Berikutnya ›</button>
    <label>Per halaman <select data-per="${ns}">${[25, 50, 100, 250].map(n => `<option ${n === per ? "selected" : ""}>${n}</option>`).join("")}</select></label>`;
}
function bindPager(ns, setPage, setPer) {
  $$(`[data-pg="${ns}"]`).forEach(b => b.addEventListener("click", () => {
    const v = Number(b.dataset.v); if (v >= 1) setPage(v);
  }));
  const sel = document.querySelector(`[data-per="${ns}"]`);
  if (sel) sel.addEventListener("change", () => setPer(Number(sel.value)));
}

/* ---------- Analytics page ---------- */
function renderAnalytics() {
  renderMonthChart("chMonthFull");
  renderWeekChart("chWeekFull");
  renderDailyChart("chDailyFull");
  renderStatusDist("chStatusFull");
  const months = monthlyAgg(filteredOrders());
  const weeks = weeklyAgg(filteredOrders());
  $("#monthTbl").innerHTML = `<thead><tr><th>Bulan</th><th class="num">Order Baru</th><th class="num">Minggu dalam Bulan</th><th>Detail Minggu</th></tr></thead><tbody>` +
    months.map(m => {
      const ws = weeks.filter(w => w.month === m.key);
      return `<tr><td><b>${m.label}</b></td><td class="num">${m.findings}</td><td class="num">${ws.length}</td>
        <td>${ws.map(w => `W${w.week}: ${w.findings}`).join(" • ") || "—"}</td></tr>`;
    }).join("") + `</tbody>`;
}

/* ---------- Procurement & PO page ---------- */
let poPage = 1, poPer = 25;
function renderProcurement() {
  const list = filteredOrders();
  const sudah = list.filter(o => o.po), belum = list.filter(o => !o.po);
  const selesai = list.filter(o => o.poState === "done").length;
  const sebagian = list.filter(o => o.poState === "partial").length;
  const lines = list.flatMap(o => o.lines);
  const fullLines = lines.filter(l => l.poOrderQty && l.poReceivedQty >= l.poOrderQty).length;
  const m = DATA.meta || {};
  $("#poStats").innerHTML = [
    ["Order Sudah PO", fmtNum(sudah.length), `${pct(sudah.length, list.length)}% coverage`],
    ["Order Belum PO", fmtNum(belum.length), `${pct(belum.length, list.length)}% dari order`],
    ["PO Selesai", fmtNum(selesai), "order • Received ≥ Order"],
    ["PO Sebagian", fmtNum(sebagian), "order • 0 < Received < Order"],
    ["Baris PO diterima penuh", fmtNum(fullLines), `dari ${fmtNum(lines.length)} baris`],
    ["ETA asli (BL) / Promise (BK)", `${fmtNum(m.etaRows || 0)} / ${fmtNum(m.promiseRows || 0)}`, `baris tanpa ETA: ${fmtNum(m.noEtaRows || 0)}`]
  ].map(s => `<div class="ach-stat"><div class="l">${s[0]}</div><div class="v">${s[1]}</div><div class="s">${esc(s[2])}</div></div>`).join("");
  renderOutBar("chOutUnit", topOutBy(list, o => o.unit, 10), "unit", v => { F.unit = F.unit === v ? "" : v; syncFilterInputs(); goMaster(); });
  renderOutBar("chOutBrand", topOutBy(list, o => o.brand, 10), "brand", v => { F.brand = F.brand === v ? "" : v; syncFilterInputs(); goMaster(); });
  renderOutBar("chOutStatus", topOutBy(list, o => o.status, 10), "status", v => { F.status = F.status === v ? "" : v; syncFilterInputs(); goMaster(); });
  renderOutBar("chOutPo", [
    { k: "PO Selesai", v: list.filter(o => o.poState === "done").reduce((a, o) => a + orderOutstanding(o), 0) },
    { k: "PO Sebagian", v: list.filter(o => o.poState === "partial").reduce((a, o) => a + orderOutstanding(o), 0) },
    { k: "PO Menunggu Supply", v: list.filter(o => o.poState === "waiting").reduce((a, o) => a + orderOutstanding(o), 0) },
    { k: "Belum PO", v: belum.reduce((a, o) => a + orderOutstanding(o), 0) }
  ].filter(x => x.v > 0), "po", null);
  const poOrders = sudah.slice().sort((a, b) => orderOutstanding(b) - orderOutstanding(a));
  $("#poTblCount").textContent = `${fmtNum(poOrders.length)} order ber-PO`;
  const pages = Math.max(1, Math.ceil(poOrders.length / poPer));
  if (poPage > pages) poPage = pages;
  const page = poOrders.slice((poPage - 1) * poPer, poPage * poPer);
  $("#poTbl").innerHTML = `<thead><tr><th>PO</th><th>IR</th><th>WO</th><th>Unit</th><th>Material</th><th class="num">Nilai</th><th class="num">Received</th><th class="num">Outstanding</th><th>ETA / Promise</th></tr></thead><tbody>` +
    page.map(o => `<tr data-key="${esc(o.key)}">
      <td><b>${esc(o.pos.join(", "))}</b><div class="sub">${esc(o.supplier || "")}</div></td>
      <td>${esc(o.ir || "—")}</td><td>${esc(o.wo || "—")}</td><td>${esc(o.unit)}</td>
      <td>${o.totalLines} baris • ${o.done} Done</td>
      <td class="num">${fmtRpM(o.totalPrice)}</td>
      <td class="num">${fmtInt(o.poReceivedQty)}/${fmtInt(o.poOrderQty)}</td>
      <td class="num">${fmtRpM(orderOutstanding(o))}</td>
      <td>${o.etaDate ? esc(fmtDate(o.etaDate) + " (" + o.etaLabel + ")") : "—"}</td></tr>`).join("") + `</tbody>`;
  $("#poPager").innerHTML = pagerHtml(poPage, pages, poOrders.length, poPer, "po");
  bindPager("po", v => { poPage = v; renderProcurement(); }, v => { poPer = v; poPage = 1; renderProcurement(); });
  bindOrderRows("#poTbl");
}
function topOutBy(list, keyFn, n) {
  const m = {};
  list.forEach(o => { const k = keyFn(o) || "—"; m[k] = (m[k] || 0) + orderOutstanding(o); });
  return Object.entries(m).map(([k, v]) => ({ k, v })).filter(x => x.v > 0)
    .sort((a, b) => b.v - a.v).slice(0, n);
}
function renderOutBar(elId, data, kind, onClick) {
  renderChart(elId, {
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, formatter: p => `${p[0].name}: ${fmtRp(p[0].value)}` },
    grid: { left: 8, right: 8, top: 8, bottom: 8, containLabel: true },
    xAxis: { type: "value", axisLabel: { color: cssVar("--muted"), formatter: v => v >= 1e9 ? (v / 1e9) + " M" : v >= 1e6 ? (v / 1e6) + " jt" : v }, splitLine: { lineStyle: { color: cssVar("--border") } } },
    yAxis: { type: "category", data: data.map(d => d.k).reverse(), axisLabel: { color: cssVar("--text"), fontSize: 11 } },
    series: [{
      type: "bar", barWidth: "58%",
      data: data.map(d => ({ value: d.v, itemStyle: { color: "#8B5CF6" } })).reverse(),
      label: { show: true, position: "right", color: cssVar("--text"), fontSize: 11, formatter: p => fmtRpM(p.value) }
    }]
  }, onClick ? p => onClick(p.name) : null);
}

/* ---------- Material Supply page ---------- */
let matPage = 1, matPer = 25, matQ = "", matStatus = "", matClass = "";
function renderSupply() {
  const lines = filteredLines();
  const done = lines.filter(lineIsDone).length;
  const partial = lines.filter(l => l.status === "Partial Received").length;
  const distinctPn = new Set(lines.map(l => l.pn).filter(Boolean)).size;
  const distinctStock = new Set(lines.map(l => l.stock).filter(Boolean)).size;
  $("#supplyStats").innerHTML = [
    ["Total Baris Material", fmtNum(lines.length), `${fmtNum(filteredOrders().length)} order`],
    ["Baris Done Supply", fmtNum(done), `${pct(done, lines.length)}% completion`],
    ["Baris Partial Received", fmtNum(partial), "diterima sebagian"],
    ["Baris Belum Done", fmtNum(lines.length - done), `${pct(lines.length - done, lines.length)}% outstanding baris`],
    ["Part (PN) Distinct", fmtNum(distinctPn), `${fmtNum(distinctStock)} Stock Code distinct`],
    ["Classification ACTIVE / PURCHASE AS", `${fmtNum(lines.filter(l => l.class === "ACTIVE").length)} / ${fmtNum(lines.filter(l => l.class === "PURCHASE AS").length)}`, `${fmtNum(lines.filter(l => !l.class).length)} baris tanpa classification`]
  ].map(s => `<div class="ach-stat"><div class="l">${s[0]}</div><div class="v">${s[1]}</div><div class="s">${esc(s[2])}</div></div>`).join("");
  renderChart("chMatDonut", {
    tooltip: { trigger: "item", formatter: p => `${p.name}: ${p.value} baris (${p.percent}%)` },
    legend: {
      bottom: 0, icon: "circle", itemWidth: 8, itemHeight: 8, itemGap: 10,
      formatter: n => { const v = n === "Done Supply" ? done : lines.length - done; return `${n} — ${pct(v, lines.length)}% (${fmtNum(v)})`; }
    },
    title: { text: pct(done, lines.length) + "%", subtext: "Baris Done", left: "center", top: "38%", textStyle: { color: cssVar("--text"), fontSize: 26, fontWeight: 800 }, subtextStyle: { color: cssVar("--muted"), fontSize: 12 } },
    series: [{
      type: "pie", radius: ["62%", "82%"], center: ["50%", "44%"], label: { show: false },
      data: [
        { name: "Done Supply", value: done, itemStyle: { color: "#22C55E" } },
        { name: "Belum Done", value: lines.length - done, itemStyle: { color: "#F59E0B" } }
      ]
    }]
  });
  const lc = {};
  lines.forEach(l => lc[l.status] = (lc[l.status] || 0) + 1);
  renderChart("chMatStatus", {
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
    grid: { left: 8, right: 8, top: 26, bottom: 8, containLabel: true },
    xAxis: { type: "category", data: STAGES.map(s => s.k), axisLabel: { color: cssVar("--muted"), fontSize: 10, interval: 0, rotate: 18 } },
    yAxis: { type: "value", axisLabel: { color: cssVar("--muted") }, splitLine: { lineStyle: { color: cssVar("--border") } } },
    series: [{
      type: "bar", barWidth: "62%",
      data: STAGES.map(s => ({ value: lc[s.k] || 0, itemStyle: { color: s.color } })),
      label: { show: true, position: "top", color: cssVar("--text"), fontWeight: 700, fontSize: 12 }
    }]
  });
  renderMatTable();
}
function matFilteredLines() {
  const q = matQ.trim().toLowerCase();
  return filteredLines().filter(l => {
    if (matStatus && l.status !== matStatus) return false;
    if (matClass && (matClass === "tanpa" ? l.class : l.class !== matClass)) return false;
    if (q) {
      const hay = [l.pn, l.pnDesc, l.stock, l.po, l.ir, l.unit, l.wo, l.desc, l.supplier].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
function renderMatTable() {
  const list = matFilteredLines();
  const pages = Math.max(1, Math.ceil(list.length / matPer));
  if (matPage > pages) matPage = pages;
  const page = list.slice((matPage - 1) * matPer, matPage * matPer);
  $("#matTbl").innerHTML = `<thead><tr><th>Unit</th><th>WO</th><th>IR</th><th>PO</th><th>PN</th><th>Deskripsi</th><th class="num">Required</th><th class="num">Received</th><th class="num">Remaining</th><th>Status</th><th>ETA / Promise</th></tr></thead><tbody>` +
    page.map(l => {
      const rem = (l.poOrderQty != null && l.poReceivedQty != null) ? Math.max(0, l.poOrderQty - l.poReceivedQty) : null;
      return `<tr data-key="${esc(l.ir || "")}" data-unit="${esc(l.unit)}">
      <td>${esc(l.unit)}</td><td>${esc(l.wo || "—")}</td><td>${esc(l.ir || "—")}</td>
      <td>${l.po ? esc(l.po) : "Belum PO"}</td>
      <td><b>${esc(l.pn)}</b><div class="sub">${esc(l.stock || "")}</div></td>
      <td class="wrapcell">${esc(l.pnDesc || "")}</td>
      <td class="num">${l.qty != null ? fmtInt(l.qty) : "—"}</td>
      <td class="num">${l.poReceivedQty != null ? fmtInt(l.poReceivedQty) : "—"}</td>
      <td class="num">${rem != null ? fmtInt(rem) : "—"}</td>
      <td>${pill(l.status)}</td>
      <td>${l.etaDate ? esc(fmtDate(l.etaDate) + " (" + l.etaLabel + ")") : "—"}</td></tr>`;
    }).join("") + `</tbody>`;
  $("#matPager").innerHTML = pagerHtml(matPage, pages, list.length, matPer, "mat") +
    `<span class="note">Menampilkan ${fmtNum(list.length)} dari ${fmtNum(filteredLines().length)} baris terfilter.</span>`;
  bindPager("mat", v => { matPage = v; renderMatTable(); }, v => { matPer = v; matPage = 1; renderMatTable(); });
  $$("#matTbl tbody tr").forEach((tr, i) => tr.addEventListener("click", () => {
    const l = page[i];
    const o = orders().find(x => x.lines.includes(l));
    if (o) openDrawer(o.key);
  }));
}

/* ---------- ETA / Promise page ---------- */
let etaTab = "all", etaPage = 1, etaPer = 25;
function renderEta() {
  const ec = etaCounts(filteredOrders());
  const ref = refDate();
  $("#etaRefDate").textContent = fmtDate(ref);
  const tabs = [{ k: "all", label: "Semua PO" }, ...ETA_BUCKETS];
  const allPoLines = filteredLines().filter(l => l.po && l.po !== "0").length;
  $("#etaChips").innerHTML = tabs.map(t => {
    const n = t.k === "all" ? allPoLines : ec[t.k] || 0;
    return `<button class="chip ${etaTab === t.k ? "active" : ""}" data-eta="${t.k}" type="button">${esc(t.label)} (${fmtNum(n)})</button>`;
  }).join("");
  $$("#etaChips .chip").forEach(b => b.addEventListener("click", () => { etaTab = b.dataset.eta; etaPage = 1; renderEta(); }));
  $("#etaStats").innerHTML = [
    ["ETA Hari Ini", fmtNum(ec.today), fmtDate(ref)],
    ["ETA 7 Hari ke Depan", fmtNum(ec.next7), "termasuk hari ini"],
    ["ETA 30 Hari ke Depan", fmtNum(ec.next30), "termasuk 7 hari"],
    ["Overdue (terkonfirmasi)", fmtNum(ec.overdue), `ETA < ${fmtDate(ref)}, belum Done`],
    ["PO Tanpa ETA", fmtNum(ec.noeta), "ada PO, tanpa ETA/Promise"],
    ["Sudah Diterima", fmtNum(ec.received), "punya ETA, tidak overdue"]
  ].map(s => `<div class="ach-stat"><div class="l">${s[0]}</div><div class="v">${s[1]}</div><div class="s">${esc(s[2])}</div></div>`).join("");
  let list = filteredLines().filter(l => l.po && l.po !== "0");
  if (etaTab !== "all") list = list.filter(l => lineEtaBucket(l) === etaTab);
  list = list.slice().sort((a, b) => (a.etaDate || "9999").localeCompare(b.etaDate || "9999"));
  $("#etaTblTitle").textContent = etaTab === "all" ? "Semua Baris PO" : (ETA_BUCKETS.find(b => b.k === etaTab) || {}).label;
  $("#etaTblNote").textContent = `${fmtNum(list.length)} baris • referensi tanggal snapshot ${fmtDate(ref)}`;
  const pages = Math.max(1, Math.ceil(list.length / etaPer));
  if (etaPage > pages) etaPage = pages;
  const page = list.slice((etaPage - 1) * etaPer, etaPage * etaPer);
  $("#etaTbl").innerHTML = `<thead><tr><th>Unit</th><th>IR</th><th>PO</th><th>Deskripsi</th><th class="num">Outstanding Qty</th><th>ETA / Promise</th><th class="num">Sisa Hari</th><th>Status</th></tr></thead><tbody>` +
    page.map(l => {
      const b = lineEtaBucket(l);
      const rem = (l.poOrderQty != null && l.poReceivedQty != null) ? Math.max(0, l.poOrderQty - l.poReceivedQty) : null;
      const days = l.etaDate && ref ? daysBetween(ref, l.etaDate) : null;
      const daysTxt = days == null ? "—" : (lineIsDone(l) ? "diterima" : (days < 0 ? `${-days} hari lewat` : days === 0 ? "hari ini" : `${days} hari lagi`));
      return `<tr data-key="${esc(l.ir || "")}" data-unit="${esc(l.unit)}">
      <td>${esc(l.unit)}</td><td>${esc(l.ir || "—")}</td><td><b>${esc(l.po)}</b></td>
      <td class="wrapcell">${esc(l.pnDesc || l.pn || "")}<div class="sub">${esc(l.pn || "")}</div></td>
      <td class="num">${rem != null ? fmtInt(rem) : "—"}</td>
      <td>${l.etaDate ? `<b style="color:${b === "overdue" ? "var(--red)" : "var(--text)"}">${fmtDate(l.etaDate)}</b> (${esc(l.etaLabel)})` : "—"}</td>
      <td class="num" style="${b === "overdue" ? "color:var(--red);font-weight:700" : ""}">${daysTxt}</td>
      <td>${pill(l.status)}</td></tr>`;
    }).join("") + `</tbody>`;
  $("#etaPager").innerHTML = pagerHtml(etaPage, pages, list.length, etaPer, "eta");
  bindPager("eta", v => { etaPage = v; renderEta(); }, v => { etaPer = v; etaPage = 1; renderEta(); });
  $$("#etaTbl tbody tr").forEach((tr, i) => tr.addEventListener("click", () => {
    const l = page[i];
    const o = orders().find(x => x.lines.includes(l));
    if (o) openDrawer(o.key);
  }));
}

/* ---------- Master Data ---------- */
let masterView = "order", masterPage = 1, masterPer = 25;
let masterSort = { key: "date", dir: -1 };
let masterExpanded = {};
let rowSort = { key: "date", dir: -1 }, rowPage = 1, rowPer = 25, rowExpanded = {};
const ROW_COLS = [
  { k: "date", label: "Date", def: true }, { k: "unit", label: "Unit", def: true },
  { k: "brand", label: "Brand", def: false }, { k: "model", label: "Model", def: false },
  { k: "wo", label: "WO", def: true }, { k: "ir", label: "IR", def: true },
  { k: "desc", label: "DESC", def: false }, { k: "pn", label: "PN", def: true },
  { k: "qty", label: "Qty", def: true }, { k: "stock", label: "Stock Code", def: true },
  { k: "pnDesc", label: "PN Desc", def: true }, { k: "price", label: "Cost", def: false },
  { k: "actPrice", label: "Actual Cost", def: false }, { k: "class", label: "Class", def: true },
  { k: "soh", label: "SOH WHS", def: true }, { k: "ro", label: "RO", def: true },
  { k: "po", label: "PO", def: true }, { k: "recv", label: "Received / Order", def: true },
  { k: "supplier", label: "Supplier", def: false }, { k: "eta", label: "ETA / Promise", def: true },
  { k: "status", label: "Status", def: true }, { k: "remark", label: "REMARK", def: true }
];
let colVisible = Object.fromEntries(ROW_COLS.map(c => [c.k, c.def]));
function applyMasterParams(params) {
  if (params.get("view")) masterView = params.get("view") === "row" ? "row" : "order";
  if (params.get("status")) { F.status = params.get("status"); syncFilterInputs(); }
}
function renderMaster() {
  $("#viewOrderBtn").classList.toggle("active", masterView === "order");
  $("#viewRowBtn").classList.toggle("active", masterView === "row");
  $("#masterOrderWrap").hidden = masterView !== "order";
  $("#masterRowWrap").hidden = masterView !== "row";
  if (masterView === "order") renderMasterOrders(); else renderMasterRows();
}
function sortOrders(list) {
  const k = masterSort.key, d = masterSort.dir;
  const val = o => k === "outstanding" ? orderOutstanding(o) : k === "eta" ? (o.etaDate || "9999") : k === "done" ? o.done : (o[k] ?? "");
  return list.slice().sort((a, b) => {
    const va = val(a), vb = val(b);
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * d;
    return String(va).localeCompare(String(vb)) * d;
  });
}
function renderMasterOrders() {
  const list = sortOrders(filteredOrders());
  $("#masterOrderCount").textContent = `${fmtNum(list.length)} order • klik baris untuk expand baris sumber, tombol Detail untuk drawer`;
  const pages = Math.max(1, Math.ceil(list.length / masterPer));
  if (masterPage > pages) masterPage = pages;
  const page = list.slice((masterPage - 1) * masterPer, masterPage * masterPer);
  const th = (label, key, cls) => `<th class="sortable ${cls || ""}" data-sort="${key}">${label}${masterSort.key === key ? (masterSort.dir === 1 ? " ▲" : " ▼") : ""}</th>`;
  let html = `<thead><tr>${th("Order", "ir")}${th("Unit", "unit")}${th("WO", "wo")}${th("PO Coverage", "po")}${th("Status", "status")}<th class="num">Baris</th>${th("Done", "done", "num")}${th("Outstanding", "outstanding", "num")}${th("ETA / Promise", "eta")}<th></th></tr></thead><tbody>`;
  page.forEach(o => {
    const open = !!masterExpanded[o.key];
    html += `<tr data-key="${esc(o.key)}" data-act="toggle">
      <td><b>${esc(o.ir ? "IR " + o.ir : "Order")}</b><div class="sub">${esc(o.desc || "")}</div></td>
      <td>${esc(o.unit)}</td><td>${esc(o.wo || "—")}</td>
      <td>${o.po ? esc(o.pos.join(", ")) : "Belum PO"}<div class="sub">${o.poState === "done" ? "PO selesai" : o.poState === "partial" ? "PO sebagian" : o.po ? "PO menunggu" : ""}</div></td>
      <td>${pill(o.status)}</td>
      <td class="num">${o.totalLines}</td><td class="num">${o.done}</td>
      <td class="num">${fmtRpM(orderOutstanding(o))}</td>
      <td>${o.etaDate ? esc(fmtDate(o.etaDate) + " (" + o.etaLabel + ")") : "—"}</td>
      <td><button class="chip" data-open="${esc(o.key)}" type="button">Detail ›</button></td></tr>`;
    if (open) {
      html += `<tr class="master-detail"><td colspan="10"><b>Baris sumber (${o.totalLines}):</b><br>` +
        o.lines.map(l => `• <b>${esc(l.pn)}</b> × ${fmtInt(l.qty)} — ${esc(l.pnDesc || "")} — ${pill(l.status)} — PO ${l.po ? esc(l.po) + " " + fmtInt(l.poReceivedQty ?? 0) + "/" + fmtInt(l.poOrderQty ?? 0) : "Belum PO"}${l.etaDate ? " — " + fmtDate(l.etaDate) + " (" + l.etaLabel + ")" : ""}`).join("<br>") +
        `</td></tr>`;
    }
  });
  html += "</tbody>";
  $("#masterOrderTbl").innerHTML = html;
  $("#masterOrderPager").innerHTML = pagerHtml(masterPage, pages, list.length, masterPer, "mo");
  bindPager("mo", v => { masterPage = v; renderMasterOrders(); }, v => { masterPer = v; masterPage = 1; renderMasterOrders(); });
  $$("#masterOrderTbl th.sortable").forEach(thEl => thEl.addEventListener("click", () => {
    const k = thEl.dataset.sort;
    if (masterSort.key === k) masterSort.dir *= -1; else masterSort = { key: k, dir: 1 };
    renderMasterOrders();
  }));
  $$("#masterOrderTbl tbody tr[data-act='toggle']").forEach(tr => tr.addEventListener("click", e => {
    if (e.target.closest("[data-open]")) { openDrawer(e.target.closest("[data-open]").dataset.open); return; }
    masterExpanded[tr.dataset.key] = !masterExpanded[tr.dataset.key];
    renderMasterOrders();
  }));
}
function rowVal(l, k) {
  switch (k) {
    case "recv": return (l.poReceivedQty ?? -1);
    case "eta": return l.etaDate || "9999";
    case "remark": return lineIsDone(l) ? (l.remark || "") : "";
    default: return l[k] ?? "";
  }
}
function renderMasterRows() {
  const q = F.q.trim().toLowerCase();
  let list = filteredLines().filter(l => {
    if (!q) return true;
    const hay = [l.pn, l.pnDesc, l.stock, l.po, l.ir, l.unit, l.wo, l.desc, l.brand, l.model, l.status, l.supplier, l.class].join(" ").toLowerCase();
    return hay.includes(q);
  });
  const k = rowSort.key, d = rowSort.dir;
  list = list.slice().sort((a, b) => {
    const va = rowVal(a, k), vb = rowVal(b, k);
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * d;
    return String(va).localeCompare(String(vb)) * d;
  });
  $("#masterRowCount").textContent = `${fmtNum(list.length)} baris terfilter • klik header untuk sorting • klik baris untuk detail`;
  $("#colPicker").innerHTML = ROW_COLS.map(c =>
    `<label><input type="checkbox" data-col="${c.k}" ${colVisible[c.k] ? "checked" : ""}> ${c.label}</label>`).join("");
  $$("#colPicker input").forEach(cb => cb.addEventListener("change", () => { colVisible[cb.dataset.col] = cb.checked; renderMasterRows(); }));
  const vis = ROW_COLS.filter(c => colVisible[c.k]);
  const pages = Math.max(1, Math.ceil(list.length / rowPer));
  if (rowPage > pages) rowPage = pages;
  const page = list.slice((rowPage - 1) * rowPer, rowPage * rowPer);
  let html = "<thead><tr>" + vis.map(c =>
    `<th class="sortable ${["qty", "price", "actPrice", "soh"].includes(c.k) ? "num" : ""}" data-sort="${c.k}">${c.label}${rowSort.key === c.k ? (rowSort.dir === 1 ? " ▲" : " ▼") : ""}</th>`).join("") + "</tr></thead><tbody>";
  page.forEach((l, i) => {
    const key = l.unit + "|" + l.ir + "|" + l.stock + "|" + i;
    const open = !!rowExpanded[key];
    html += "<tr data-rk=\"" + esc(key) + "\">" + vis.map(c => {
      let v = "";
      switch (c.k) {
        case "date": v = fmtDate(l.date); break;
        case "qty": v = l.qty != null ? fmtInt(l.qty) : "—"; break;
        case "price": v = fmtRp(l.price); break;
        case "actPrice": v = fmtRp(l.actPrice); break;
        case "recv": v = l.poOrderQty != null ? `${fmtInt(l.poReceivedQty ?? 0)}/${fmtInt(l.poOrderQty)}` : "—"; break;
        case "eta": v = l.etaDate ? fmtDate(l.etaDate) + " (" + l.etaLabel + ")" : "—"; break;
        case "status": v = pill(l.status); break;
        case "remark": v = esc(lineIsDone(l) ? (l.remark || "—") : "—"); break;
        case "pn": v = `<b>${esc(l.pn)}</b>`; break;
        case "pnDesc": v = esc(l.pnDesc || ""); break;
        case "class": v = esc(l.class || "—"); break;
        case "ro": v = esc(l.ro || "—"); break;
        case "po": v = l.po ? esc(l.po) : "Belum PO"; break;
        case "soh": v = l.soh != null ? fmtInt(l.soh) : "—"; break;
        default: v = esc(l[c.k] ?? "—");
      }
      const num = ["qty", "price", "actPrice", "soh"].includes(c.k) ? ' class="num"' : "";
      return `<td${num}>${v}</td>`;
    }).join("") + "</tr>";
    if (open) html += `<tr class="master-detail"><td colspan="${vis.length}">${lineDetailHtml(l)}</td></tr>`;
  });
  html += "</tbody>";
  $("#masterRowTbl").innerHTML = html;
  $("#masterRowPager").innerHTML = pagerHtml(rowPage, pages, list.length, rowPer, "mr") +
    `<span class="note">Menampilkan ${fmtNum(list.length)} baris (filter global aktif).</span>`;
  bindPager("mr", v => { rowPage = v; renderMasterRows(); }, v => { rowPer = v; rowPage = 1; renderMasterRows(); });
  $$("#masterRowTbl th.sortable").forEach(thEl => thEl.addEventListener("click", () => {
    const kk = thEl.dataset.sort;
    if (rowSort.key === kk) rowSort.dir *= -1; else rowSort = { key: kk, dir: 1 };
    renderMasterRows();
  }));
  $$("#masterRowTbl tbody tr[data-rk]").forEach(tr => tr.addEventListener("click", () => {
    rowExpanded[tr.dataset.rk] = !rowExpanded[tr.dataset.rk];
    renderMasterRows();
  }));
}

/* ---------- Order Detail Drawer ---------- */
function openDrawer(key) {
  const o = orders().find(x => (x.key || x.ir || ("WO:" + x.wo)) === key) || orders().find(x => x.ir === key);
  if (!o) return;
  const steps = ["Waiting RO", "Waiting Supply", "Partial Received", "Done Supply"];
  const stepIdx = o.status === "Done Supply" ? 3 : (o.status === "Sebagian Done" ? 2 : (o.status === "Waiting Supply" ? 1 : 0));
  const title = o.ir ? ("IR " + o.ir) : ("Order — " + (o.wo ? ("WO " + o.wo) : o.unit));
  let poText = o.status === "No Status" ? "Belum ada di 14V" : ("Belum PO • RO: " + roSummary(o));
  if (o.po) {
    poText = "Sudah PO: PO " + o.pos.join(", ") + " • Received " + o.poReceivedQty + "/" + o.poOrderQty + " dari 14V";
    if (o.etaDate) poText += " • " + (o.etaLabel || "ETA") + " terdekat " + fmtDate(o.etaDate);
  }
  $("#drawerTitle").textContent = title;
  $("#drawerSub").innerHTML = pill(o.status);
  $("#drawerBody").innerHTML = `
    <div style="font-weight:700;margin-top:2px">${esc(o.desc || "")}</div>
    <div class="meta" style="color:var(--muted);font-size:13px;margin-top:6px">Unit ${esc(o.unit)} • ${esc(o.model || "")} (${esc(o.brand || "")}) • WO ${esc(o.wo || "—")} • Input ${fmtDate(o.date)} • Week ${esc(o.week || "—")}<br>Nilai part ${fmtRp(o.totalPrice)} • ${esc(poText)}</div>
    <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:12px"><span>${o.done} dari ${o.totalLines} baris part Done Supply</span><b style="font-size:26px;color:${o.progress >= 75 ? "var(--green)" : o.progress > 0 ? "var(--brand2)" : "var(--red)"}">${o.progress}%</b></div>
    <div class="progress"><i style="width:${o.progress}%"></i></div>
    <div class="stepper">${steps.map((s, i) => `<div class="step ${i < stepIdx ? "done" : i === stepIdx ? "on" : ""}">${s}</div>`).join("")}</div>
    <div class="lines"><h2 style="font-size:15px;margin:16px 0 8px">BARIS PART (${o.totalLines})</h2>${o.lines.map(lineCard).join("")}</div>
    <div class="note" style="margin-top:10px">Menutup drawer kembali ke tampilan &amp; filter sebelumnya — konteks tidak berubah.</div>`;
  $("#orderDrawer").classList.add("open");
  $("#drawerScrim").classList.add("open");
}
function closeDrawer() {
  $("#orderDrawer").classList.remove("open");
  $("#drawerScrim").classList.remove("open");
}
function roSummary(o) {
  const s = [...new Set(o.lines.map(l => l.ro).filter(r => r && r !== "0"))];
  return s.length ? s.join(", ") : "Belum ada RO";
}
function lineCard(l) {
  const recv = (l.poOrderQty != null) ? `${l.poReceivedQty ?? "—"}/${l.poOrderQty}` : "—";
  const hasPo = !!(l.po && l.po !== "0");
  const cls = (l.class && l.class !== "#REF!") ? l.class : "—";
  const sohLain = `SSCP ${l.sohSscp ?? "—"} • ACP ${l.sohAcp ?? "—"} • WKP ${l.sohWkp ?? "—"} • PROD ${l.sohProd ?? "—"}`;
  const chips = [
    ["Classification", `<span class="dot ${cls === "ACTIVE" ? "blue" : cls === "PURCHASE AS" ? "yellow" : "grey"}"></span>${esc(cls)}`],
    ...((hasPo && l.class !== "PURCHASE AS") ? [] : [["RO Status", `<span class="dot ${roDot(l.ro)}"></span>${esc(l.ro || "—")}`]]),
    ["PO", esc(l.po || "Belum PO")],
    ["Received", esc(recv)],
    ["Supplier", esc((!l.supplier || l.supplier === "0") ? "—" : l.supplier)],
    ["ETA / Promise", l.etaDate ? esc(fmtDate(l.etaDate) + " (" + l.etaLabel + ")") : "—"],
    ["SOH (WHS)", esc(l.soh ?? "—")],
    ["SOH Lain", esc(sohLain)],
    ["REMARK", esc(lineIsDone(l) ? (l.remark || "—") : "—")]
  ];
  return `<div class="line">
    <div class="ltop"><div><span class="pn">${esc(l.pn)}</span> × ${esc(l.qty)}<div class="pd">${esc(l.pnDesc || "")}</div></div>${pill(l.status)}</div>
    <div class="info">${chips.map(c => `<div class="infochip"><div class="l">${c[0]}</div><div class="v">${c[1]}</div></div>`).join("")}</div>
    <div class="reason">${esc(l.autoReason || "")}</div>
  </div>`;
}
function lineDetailHtml(l) {
  return `<b>${esc(l.pn)}</b> × ${fmtInt(l.qty)} — ${esc(l.pnDesc || "")}<br>
    Unit ${esc(l.unit)} • WO ${esc(l.wo || "—")} • IR ${esc(l.ir || "—")} • ${esc(l.desc || "")}<br>
    Class ${esc(l.class || "—")} • RO ${esc(l.ro || "—")} • PO ${l.po ? esc(l.po) : "Belum PO"} • Received ${l.poReceivedQty != null ? fmtInt(l.poReceivedQty) + "/" + fmtInt(l.poOrderQty) : "—"} • Supplier ${esc(l.supplier || "—")}<br>
    SOH WHS ${fmtInt(l.soh ?? 0)} (SSCP ${fmtInt(l.sohSscp ?? 0)} • ACP ${fmtInt(l.sohAcp ?? 0)} • WKP ${fmtInt(l.sohWkp ?? 0)} • PROD ${fmtInt(l.sohProd ?? 0)}) • Cost ${fmtRp(l.price)} • Actual ${fmtRp(l.actPrice)}<br>
    ETA/Promise ${l.etaDate ? fmtDate(l.etaDate) + " (" + l.etaLabel + ")" : "—"} • REMARK ${esc(lineIsDone(l) ? (l.remark || "—") : "—")}<br>
    <i>${esc(l.autoReason || "")}</i>`;
}

/* ---------- Data Update info ---------- */
function renderDsInfo() {
  const m = DATA.meta || {};
  $("#dsInfo").innerHTML = `Sumber: <b>${esc(m.source || "DAILY_MASTER")}</b> • Snapshot: <b>${fmtDate(m.snapshot || "")}</b> • ` +
    `${fmtNum(m.rows || 0)} baris • ${fmtNum(m.orders || 0)} order • ${fmtNum(m.totalIR || 0)} IR unik • ${fmtNum(m.totalFinding || 0)} WO • ` +
    `Join 14V: ${fmtNum(m.matched || 0)} baris match / ${fmtNum(m.unmatched || 0)} belum ada di 14V • ` +
    `ETA asli (BL): ${fmtNum(m.etaRows || 0)} • Promise (BK): ${fmtNum(m.promiseRows || 0)} • Tanpa ETA: ${fmtNum(m.noEtaRows || 0)}<br>` +
    (liveOk ? `<span style="color:var(--green)">● Live sync aktif</span> — data dibaca dari Google Sheet "Monitoring Orderan Daily".`
      : `<span style="color:var(--brand2)">● Menampilkan snapshot data.json</span> — ${esc(liveNote || "live belum terverifikasi")}`) +
    (m.filename ? `<br>File live terakhir: ${esc(m.filename)} • ${esc(m.uploadedAt || "")}` : "");
}

/* --- Excel parsing + upload (header-name based, dynamic header row) ---
 * Aturan yang dipakai (port persis build_bse.py, sama dengan data.json):
 * - Kolom dipetakan by HEADER NAME (trim + normalisasi case/spasi), header row
 *   dicari dinamis di 25 baris pertama (P1 dulu baris 15, 14V dulu baris 5).
 *   Kolom wajib yang hilang => upload GAGAL dengan pesan jelas (fail-hard),
 *   sebelum data apa pun berubah. Ini pelajaran insiden ACUAX di Inspection.
 * - Join 14V dengan (IR, Stock Code), match pertama yang dipakai.
 * - SOH WHS dari kolom SOH WHS P1; SOH per warehouse lain ikut disimpan.
 * - Auto-status per baris (berurutan): Done Supply kalau ada PO dan
 *   (Received or 0) >= (Order or 0) — null dipaksa 0, tanpa syarat
 *   Order>0 (baris PO 0/0 ikut Done) — atau PO Outstanding == 0,
 *   atau CLASS=ACTIVE dan RO=STORES dan SOH WHS >= Qty; Partial
 *   Received kalau 0 < Received < Order; Waiting Supply kalau ada PO
 *   tapi Received 0; Waiting RO kalau belum ada PO; No Status kalau
 *   baris belum ada di 14V. PURCHASE AS tidak pernah Done via stok.
 *   TIDAK ada status Cancelled: baris RO=CANCELLED jatuh ke Waiting RO.
 * - ETA = PO ETA (kolom BL 14V) kalau ada, kalau tidak PO Promise
 *   Date (BK), dilabeli ETA / Promise. Nilai BL berbentuk teks
 *   yyyymmdd (mis. 20260831) ikut diparse jadi tanggal.
 * - REMARK hanya tampil di baris Done Supply; baris lain "—".
 * - Per order: status = baris paling tertinggal (No Status paling
 *   tertinggal, lalu Waiting RO, Waiting Supply, Partial Received,
 *   Done); Sebagian Done kalau sebagian baris Done; progress = baris
 *   Done / total baris. Order tanpa IR dikelompokkan per
 *   WO+Unit+DESC+date.
 */
function numOr(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  if (typeof v === "number") return v;
  const n = Number(String(v).replace(",", "."));
  return isNaN(n) ? fallback : n;
}
function strVal(v) { return v === null || v === undefined ? "" : String(v).trim(); }
function excelDateToISO(v) {
  if (v === null || v === undefined || v === "") return "";
  // SheetJS (cellDates:true) membuat Date dari komponen tanggal Excel sebagai
  // WAKTU LOKAL browser — jadi baca dengan getter lokal (getFullYear/dst.),
  // BUKAN getUTC*: di browser WIB, getUTCDate menggeser tanggal mundur 1 hari
  // (inilah sebabnya data live Sheet hasil upload lama tanggalnya -1 hari
  // dibanding file Excel). Cabang serial numerik di bawah tetap memakai UTC
  // karena serial diubah jadi milidetik UTC-midnight.
  const isDate = (typeof v === "object" && Object.prototype.toString.call(v) === "[object Date]") || (v instanceof Date);
  if (isDate && !isNaN(v)) return v.getFullYear() + "-" + String(v.getMonth() + 1).padStart(2, "0") + "-" + String(v.getDate()).padStart(2, "0");
  if (typeof v === "number") {
    if (v >= 20000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 86400000)); return d.toISOString().slice(0, 10); }
    const s = String(Math.round(v));
    if (/^(19|20)\d{6}$/.test(s)) return s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8);
    return "";
  }
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^(19|20)\d{6}$/.test(s)) return s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8);
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(s)) { const p = s.split("/"); return p[2] + "-" + p[1].padStart(2, "0") + "-" + p[0].padStart(2, "0"); }
  const mon = { JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", MEI: "05", JUN: "06", JUL: "07", AUG: "08", AGU: "08", SEP: "09", OCT: "10", OKT: "10", NOV: "11", DEC: "12", DES: "12" };
  const m2 = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3,})[-\s](\d{2}|\d{4})$/);
  if (m2 && mon[m2[2].toUpperCase().slice(0, 3)]) {
    let y = m2[3]; if (y.length === 2) y = (Number(y) >= 70 ? "19" : "20") + y;
    return y + "-" + mon[m2[2].toUpperCase().slice(0, 3)] + "-" + m2[1].padStart(2, "0");
  }
  return "";
}
function normHeader(v) { return String(v ?? "").trim().replace(/\s+/g, " ").toUpperCase(); }
function sheetRowsRaw(wb, name) {
  const ws = wb.Sheets[name];
  if (!ws) return null;
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  // Sel formula yang error (#REF! dsb.) dibuang sheet_to_json (null),
  // padahal teks formatnya ("#REF!") adalah data yang tampil di Excel.
  // Kembalikan dari properti w sel tersebut.
  Object.keys(ws).forEach(addr => {
    if (addr[0] === "!") return;
    const cell = ws[addr];
    if (!cell || cell.t !== "e") return;
    const rc = XLSX.utils.decode_cell(addr);
    if (rows[rc.r]) rows[rc.r][rc.c] = cell.w || "#REF!";
  });
  return rows;
}
// Cari header row: scan baris awal, pilih baris dengan required headers terbanyak.
// Gagal (fail-hard) bila ada kolom wajib yang tidak ketemu — sebut nama kolomnya.
function detectHeader(rows, required, sheetName) {
  const scan = Math.min(rows.length, 25);
  let best = null;
  for (let r = 0; r < scan; r++) {
    const row = rows[r] || [];
    const map = {};
    row.forEach((v, c) => {
      const n = normHeader(v);
      if (n && !(n in map)) map[n] = c;
    });
    const found = required.filter(n => n in map);
    if (!best || found.length > best.found.length) best = { row: r, map, found };
    if (found.length === required.length) break;
  }
  if (!best || best.found.length < required.length) {
    const missing = required.filter(n => !(best && n in best.map));
    throw new Error(`Sheet ${sheetName}: kolom wajib tidak ditemukan setelah memindai ${scan} baris awal: ${missing.join(", ")}. Cek nama header di Excel — import dibatalkan, tidak ada data yang berubah.`);
  }
  return best;
}
const P1_REQUIRED = ["DATE", "UNIT", "BRAND", "TYPE", "WO", "IR/PR", "DESC", "PN", "QTY", "STOCK CODE", "PN DESC", "COST", "ACTUAL COST", "SOH WHS", "REMARK", "XX"];
const P1_OPTIONAL = ["PIC", "SOH SSCP", "SOH ACP", "SOH WKP", "SOH PROD"];
// QUIRK FILE SUMBER (terverifikasi 2026-12-03): header "xx" (class) tertulis di
// kolom Y (index 24), sedangkan DATA class (A/P) ada di kolom X (index 23) —
// header dan data tidak sejajar untuk kolom terakhir ini. Header-name mapping
// murni akan membaca kolom kosong sehingga CLASS selalu "" dan shortcut stok
// ACTIVE+STORES tidak pernah jalan. Karena itu kolom class diselesaikan dengan
// validasi data: pakai kolom hasil header-name bila berisi nilai A/P; bila
// kosong, pakai kolom di sebelah kirinya bila berisi A/P. Semua kolom wajib
// lain sudah diverifikasi sejajar (header index == data index).
function resolveClassColumn(rows, headerRow, map) {
  const mapped = map["XX"];
  if (mapped === undefined) return -1;
  const countAP = col => {
    let n = 0;
    for (let i = headerRow + 1; i < rows.length; i++) {
      const v = rows[i] ? strVal(rows[i][col]) : "";
      if (v === "A" || v === "P") n++;
    }
    return n;
  };
  if (countAP(mapped) > 0) return mapped;
  if (mapped > 0 && countAP(mapped - 1) > 0) return mapped - 1;
  return mapped;
}
const V14_REQUIRED = ["IR/PR NO", "STOCK CODE", "RO STATUS", "PO NO", "SUPPLIER NAME", "PO ORDER QTY", "PO RECEIVED QTY", "PO OUTSTANDING QTY", "PO PROMISE DATE", "PO ETA"];
function cleanRemark(raw) {
  const t = strVal(raw);
  if (!t) return "";
  const u = t.toUpperCase();
  if (u === "DONE" || u === "COMPLETED") return "Selesai";
  if (u === "CLOSED") return "Closed";
  if (u === "BACKLOG") return "Backlog";
  if (u === "WAIT PO" || u === "WAITPO") return "Wait PO";
  if (u === "CANCEL") return "Cancel";
  if (/^RS\d+$/.test(u)) return "PO " + u;
  if (/^T\d+\/\d+$/.test(u)) return u;
  return t;
}
function isoWeek(iso) {
  const d = new Date(iso + "T00:00:00Z");
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const fday = (firstThu.getUTCDay() + 6) % 7;
  firstThu.setUTCDate(firstThu.getUTCDate() - fday + 3);
  return String(1 + Math.round((d - firstThu) / (7 * 86400000)));
}
function parseBseWorkbook(XLSX, wb, filename) {
  // 14V: header dicari dinamis (dulu baris 5). Join (IR, Stock Code), match pertama menang.
  const rows14 = sheetRowsRaw(wb, "14V");
  if (!rows14) throw new Error("Sheet 14V tidak ditemukan di file Excel.");
  const h14 = detectHeader(rows14, V14_REQUIRED, "14V");
  const c14 = h14.map;
  const v14 = {};
  for (let i = h14.row + 1; i < rows14.length; i++) {
    const r = rows14[i];
    if (!r || r[c14["IR/PR NO"]] === null || r[c14["IR/PR NO"]] === "") continue;
    const k = strVal(r[c14["IR/PR NO"]]) + "|" + strVal(r[c14["STOCK CODE"]]);
    if (!(k in v14)) v14[k] = r;
  }
  // P1: header dicari dinamis (dulu baris 15). Baris 1-14 adalah catatan acak — diabaikan.
  const rowsP1 = sheetRowsRaw(wb, "P1");
  if (!rowsP1) throw new Error("Sheet P1 tidak ditemukan di file Excel.");
  const hP1 = detectHeader(rowsP1, P1_REQUIRED, "P1");
  const c = hP1.map;
  const cClass = resolveClassColumn(rowsP1, hP1.row, c);
  const has = n => (n in c) ? c[n] : -1;
  const cPic = has("PIC"), cSscp = has("SOH SSCP"), cAcp = has("SOH ACP"), cWkp = has("SOH WKP"), cProd = has("SOH PROD");
  const lines = [];
  let etaEta = 0, etaPromise = 0, etaNone = 0, matched = 0, unmatched = 0;
  for (let idx = 0; idx < rowsP1.length - (hP1.row + 1); idx++) {
    const r = rowsP1[hP1.row + 1 + idx];
    if (!r || r[c["DATE"]] === null || r[c["DATE"]] === undefined) continue;
    const ir = strVal(r[c["IR/PR"]]), stock = strVal(r[c["STOCK CODE"]]);
    const clsRaw = cClass >= 0 ? strVal(r[cClass]) : "";
    const cls = clsRaw === "A" ? "ACTIVE" : (clsRaw === "P" ? "PURCHASE AS" : "");
    const sohWhs = numOr(r[c["SOH WHS"]], 0);
    const m = v14[ir + "|" + stock];
    let po = "", ro = "", supplier = "", poOrder = null, poRecv = null, poOut = null, eta = "", etaLabel = "";
    if (m) {
      matched++;
      po = strVal(m[c14["PO NO"]]); ro = strVal(m[c14["RO STATUS"]]);
      poOrder = numOr(m[c14["PO ORDER QTY"]], null); poRecv = numOr(m[c14["PO RECEIVED QTY"]], null); poOut = numOr(m[c14["PO OUTSTANDING QTY"]], null);
      supplier = strVal(m[c14["SUPPLIER NAME"]]);
      eta = excelDateToISO(m[c14["PO ETA"]]);
      if (eta) { etaLabel = "ETA"; }
      else { eta = excelDateToISO(m[c14["PO PROMISE DATE"]]); etaLabel = eta ? "Promise" : ""; }
      if (etaLabel === "ETA") etaEta++;
      else if (etaLabel === "Promise") etaPromise++;
      else etaNone++;
    } else {
      unmatched++;
    }
    if (po === "0") po = "";
    if (ro === "0") ro = "";
    const qty = numOr(r[c["QTY"]], 0);
    const l = {
      no: hP1.row + 2 + idx, date: excelDateToISO(r[c["DATE"]]), unit: strVal(r[c["UNIT"]]),
      model: strVal(r[c["TYPE"]]), brand: strVal(r[c["BRAND"]]), wo: strVal(r[c["WO"]]), ir: ir,
      desc: strVal(r[c["DESC"]]), exec: "", mat: "",
      pn: strVal(r[c["PN"]]), qty: qty, stock: stock, pnDesc: strVal(r[c["PN DESC"]]),
      price: numOr(r[c["COST"]], 0), actPrice: numOr(r[c["ACTUAL COST"]], 0), class: cls,
      soh: sohWhs, sohSscp: cSscp >= 0 ? numOr(r[cSscp], 0) : 0, sohAcp: cAcp >= 0 ? numOr(r[cAcp], 0) : 0,
      sohWkp: cWkp >= 0 ? numOr(r[cWkp], 0) : 0, sohWhs: sohWhs, sohProd: cProd >= 0 ? numOr(r[cProd], 0) : 0,
      ro: ro, po: po, poOrderQty: poOrder, poReceivedQty: poRecv, poOutstandingQty: poOut,
      etaDate: eta, etaLabel: etaLabel, supplier: supplier, week: "", status: "", autoReason: "",
      remark: ""
    };
    if (l.date) l.week = isoWeek(l.date);
    const remarkRaw = strVal(r[c["REMARK"]]);
    if (!m) {
      l.status = "No Status"; l.autoReason = "Belum ada di 14V";
    } else {
      const hasPo = po !== "";
      let done = false, reason = "";
      if (hasPo && (poRecv || 0) >= (poOrder || 0)) {
        done = true; reason = "Auto: PO " + po + " Received " + fmtInt(poRecv || 0) + "/" + fmtInt(poOrder || 0);
      } else if (hasPo && poOut !== null && poOut === 0) {
        done = true; reason = "Auto: PO " + po + " Outstanding 0";
      } else if (cls === "ACTIVE" && ro === "STORES" && sohWhs !== null && qty !== null && sohWhs >= qty) {
        done = true; reason = "Auto: ACTIVE STORES SOH WHS " + fmtInt(sohWhs) + " >= Qty " + fmtInt(qty);
      }
      if (done) {
        l.status = "Done Supply"; l.autoReason = reason;
      } else if (hasPo && poOrder !== null && poRecv !== null && poRecv > 0 && poRecv < poOrder) {
        l.status = "Partial Received"; l.autoReason = "Auto: PO " + po + " Received " + fmtInt(poRecv) + "/" + fmtInt(poOrder);
      } else if (hasPo) {
        l.status = "Waiting Supply";
        l.autoReason = poOrder !== null ? ("Auto: PO " + po + " Received " + fmtInt(poRecv || 0) + "/" + fmtInt(poOrder)) : ("Auto: PO " + po + " (received belum terdata di 14V)");
      } else {
        l.status = "Waiting RO"; l.autoReason = "Auto: belum ada PO";
      }
    }
    // REMARK: hanya tampil di baris Done Supply.
    if (l.status === "Done Supply") l.remark = cleanRemark(remarkRaw);
    lines.push(l);
  }
  // Kelompokkan jadi order (IR, kalau tidak ada IR: FND:unit|desc|date)
  const groups = {}, orderKeys = [];
  lines.forEach(l => {
    const key = l.ir ? l.ir : ("FND:" + l.unit + "|" + l.desc + "|" + l.date);
    if (!groups[key]) { groups[key] = []; orderKeys.push(key); }
    groups[key].push(l);
  });
  const RANK = { "Waiting RO": 0, "Waiting Supply": 1, "Partial Received": 2, "Done Supply": 3, "Executed": 3, "No Status": -1 };
  function orderStatus(ls) {
    const sts = ls.map(l => l.status);
    if (sts.every(s => s === "No Status")) return "No Status";
    if (sts.every(s => s === "Done Supply" || s === "Executed")) return "Done Supply";
    if (sts.some(s => s === "Done Supply" || s === "Executed")) return "Sebagian Done";
    return sts.slice().sort((a, b) => (RANK[a] ?? 0) - (RANK[b] ?? 0))[0];
  }
  const orders = orderKeys.map(key => {
    const ls = groups[key], f = ls[0];
    const done = ls.filter(l => l.status === "Done Supply" || l.status === "Executed").length;
    const pos = []; ls.forEach(l => { if (l.po && pos.indexOf(l.po) < 0) pos.push(l.po); });
    const poOrder = ls.reduce((a, l) => a + (l.poOrderQty || 0), 0);
    const poRecv = ls.reduce((a, l) => a + (l.poReceivedQty || 0), 0);
    let poState = "none";
    if (pos.length) { poState = (poOrder > 0 && poRecv >= poOrder) ? "done" : (poRecv > 0 ? "partial" : "waiting"); }
    let etaDate = "", etaLabel = "";
    for (const l of ls) { if (l.etaDate) { etaDate = l.etaDate; etaLabel = l.etaLabel; break; } }
    const sup = ls.map(l => l.supplier).find(s => s && s !== "0") || "";
    return {
      ir: f.ir, wo: f.wo, unit: f.unit, model: f.model, brand: f.brand, desc: f.desc, date: f.date, week: f.week,
      lines: ls, totalLines: ls.length, done: done, progress: ls.length ? pyRound(done / ls.length * 100) : 0,
      status: orderStatus(ls), exec: "",
      po: pos.length ? pos[0] : "", pos: pos, etaDate: etaDate, etaLabel: etaLabel, supplier: sup,
      totalPrice: ls.reduce((a, l) => a + (l.actPrice || 0), 0),
      poOrderQty: poOrder, poReceivedQty: poRecv, poState: poState, key: key
    };
  });
  // Bulan / minggu: order distinct per bulan (Date P1) dan per ISO week.
  const woByWeek = {}, woByMonth = {}, weekMonth = {};
  orders.forEach(o => {
    if (!o.date) return;
    const mo = o.date.slice(0, 7), wk = o.week;
    (woByMonth[mo] = woByMonth[mo] || new Set()).add(o.key);
    if (wk) {
      (woByWeek[wk] = woByWeek[wk] || new Set()).add(o.key);
      if (mo) { weekMonth[wk] = weekMonth[wk] || {}; weekMonth[wk][mo] = (weekMonth[wk][mo] || 0) + 1; }
    }
  });
  const weeks = Object.keys(woByWeek).sort((a, b) => Number(a) - Number(b)).map(w => {
    let mk = ""; let best = 0;
    Object.entries(weekMonth[w] || {}).forEach(([m, n]) => { if (n > best) { best = n; mk = m; } });
    return { week: Number(w), findings: woByWeek[w].size, target: 0, month: mk };
  });
  const months = Object.keys(woByMonth).sort().map(m => {
    const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7));
    return { key: m, label: ID_MONTHS[mo - 1] + " " + y, findings: woByMonth[m].size, target: 0 };
  });
  const maxDate = lines.map(l => l.date).filter(Boolean).sort().pop() || "";
  const totalActual = lines.reduce((a, l) => a + (l.actPrice || 0), 0);
  const meta = {
    title: "MONITORING ORDERAN DAILY | OPERATIONS CONTROL",
    year: 2026, month: "Desember", week: 49,
    totalFinding: new Set(lines.map(l => l.wo).filter(Boolean)).size,
    totalIR: new Set(lines.map(l => l.ir).filter(Boolean)).size,
    material: 0, nonMaterial: 0, executedWO: 0,
    targetDaily: 0, targetWeekly: 0, targetMonthly: 0,
    source: filename || "DAILY_MASTER_0_xnzd.xlsx", snapshot: maxDate,
    rows: lines.length, orders: orders.length,
    irOrders: orders.filter(o => o.ir).length,
    unassignedGroups: orders.filter(o => !o.ir).length,
    generated: new Date().toISOString().slice(0, 10),
    totalActual: totalActual,
    matched: matched, unmatched: unmatched,
    etaRows: etaEta, promiseRows: etaPromise, noEtaRows: etaNone
  };
  return { meta: meta, months: months, weeks: weeks, orders: orders };
}

/* --- Live sync + upload panel (logika sama persis dengan versi lama) --- */
function refreshUploadPanel() {
  const st = $("#uploadStatus"), lock = $("#uploadLock"), form = $("#uploadForm"), metaEl = $("#uploadMeta"), ub = $("#unlockUploadBtn");
  if (!st) return;
  if (!CFG.APPS_SCRIPT_URL) {
    st.textContent = "⚠️ Upload publik belum aktif — Apps Script belum dipasang. Situs menampilkan snapshot data.json. (Isi APPS_SCRIPT_URL di config.js setelah deploy Apps Script.)";
    if (ub) ub.disabled = true;
    if (lock) lock.hidden = false;
    if (form) form.hidden = true;
  } else if (!uploadUnlocked) {
    st.textContent = (liveNote ? liveNote + " " : "") + "🔒 Terkunci — masukkan PIN untuk membuka upload. PIN sama dengan update Shutdown / Monitoring Backlog Wheel.";
    if (ub) ub.disabled = false;
    if (lock) lock.hidden = false;
    if (form) form.hidden = true;
  } else {
    st.textContent = "🔓 Upload terbuka — pilih file Excel terbaru lalu tekan Upload Excel Terbaru.";
    if (lock) lock.hidden = true;
    if (form) form.hidden = false;
  }
  if (metaEl) {
    const m = DATA && DATA.meta ? DATA.meta : {};
    metaEl.textContent = (m.filename || m.uploadedAt) ? ("Data live terakhir: " + (m.filename || "") + " • " + (m.uploadedAt || "")) : "";
  }
}
function unlockUpload() {
  const msg = $("#uploadMsg");
  if (!CFG.APPS_SCRIPT_URL) {
    if (msg) msg.textContent = "Upload publik belum aktif — Apps Script belum dipasang.";
    return;
  }
  const pin = ($("#uploadPin").value || "").trim();
  if (!pin) { if (msg) msg.textContent = "Masukkan PIN dulu."; return; }
  sessionPin = pin; uploadUnlocked = true;
  $("#uploadPin").value = "";
  refreshUploadPanel();
  if (msg) msg.textContent = "PIN dimasukkan — PIN akan dicek server saat upload. Pilih file Excel lalu tekan Upload Excel Terbaru.";
}
function lockUpload() {
  sessionPin = ""; uploadUnlocked = false;
  refreshUploadPanel();
  const msg = $("#uploadMsg"); if (msg) msg.textContent = "Panel dikunci lagi.";
}
let _xlsxPromise = null;
function loadSheetJS() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (_xlsxPromise) return _xlsxPromise;
  _xlsxPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
    s.onload = () => window.XLSX ? resolve(window.XLSX) : reject(new Error("SheetJS gagal dimuat"));
    s.onerror = () => reject(new Error("Gagal memuat SheetJS dari CDN — cek koneksi internet"));
    document.head.appendChild(s);
  });
  return _xlsxPromise;
}
async function uploadExcel() {
  const msg = $("#uploadMsg");
  const setMsg = t => { if (msg) msg.textContent = t; };
  if (!CFG.APPS_SCRIPT_URL) { setMsg("Upload publik belum aktif — Apps Script belum dipasang."); return; }
  if (!uploadUnlocked) { setMsg("Buka kunci dulu dengan PIN."); return; }
  const fileEl = $("#excelFile");
  const file = fileEl && fileEl.files ? fileEl.files[0] : null;
  if (!file) { setMsg("Pilih file Excel dulu."); return; }
  setMsg("Memuat SheetJS…");
  let XLSX;
  try { XLSX = await loadSheetJS(); }
  catch (e) { setMsg(e.message); return; }
  setMsg("Membaca dan mem-parse " + file.name + "… (file besar bisa makan waktu ~10 detik)");
  let data;
  try {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array", cellDates: true });
    data = parseBseWorkbook(XLSX, wb, file.name);
  } catch (e) { setMsg("Gagal mem-parse Excel: " + e.message); return; }
  const lineCount = data.orders.reduce((a, o) => a + o.lines.length, 0);
  if (!data.orders.length || !lineCount) { setMsg("File tidak berisi data order — cek sheet P1 / 14V."); return; }
  // Rekonsiliasi vs import sebelumnya (skill resilient_spreadsheet_import): perubahan
  // baris/order >25% ditandai sebagai peringatan sebelum dikirim — user tetap bisa
  // lanjut karena ini hanya peringatan di log pesan, bukan pemblokiran diam-diam.
  const prev = DATA && DATA.meta ? DATA.meta : null;
  let warn = "";
  if (prev && prev.rows && Math.abs(lineCount - prev.rows) / prev.rows > 0.25) {
    warn = ` ⚠️ Perhatian: jumlah baris berubah besar (${prev.rows} → ${lineCount}). Periksa file sebelum yakin.`;
  }
  const sentAt = new Date().toISOString();
  setMsg("Mengunggah ke Google Sheet: " + data.orders.length + " order, " + lineCount.toLocaleString("id-ID") + " baris…" + warn);
  let out;
  try {
    out = await postToScript({ action: "uploadData", pin: sessionPin, filename: file.name, uploadedAt: sentAt, data: data });
  } catch (e) {
    // Koneksi putus pas nunggu respons — upload-nya bisa jadi SUDAH kesimpan
    // di server (payload besar, respons lambat). Cek dulu sebelum bilang gagal.
    setMsg("Koneksi putus pas nunggu respons server — lagi ngecek apakah upload-nya sebenarnya kesimpan…");
    const landed = await checkUploadLanded(sentAt, data.orders.length, lineCount);
    if (landed) {
      data.meta.filename = file.name;
      data.meta.uploadedAt = landed.uploadedAt || sentAt;
      DATA = data;
      renderAll();
      setMsg("✅ Upload sebenarnya kesimpan: " + data.orders.length + " order, " + lineCount.toLocaleString("id-ID") + " baris dari " + file.name + " (koneksi sempat putus pas nunggu respons, tapi data masuk).");
      await fetchLive();
      if (fileEl) fileEl.value = "";
      return;
    }
    setMsg("Gagal menghubungi Apps Script: " + e.message + " — data belum kesimpan, cek koneksi lalu upload lagi.");
    return;
  }
  if (!out || !out.ok) {
    if (out && /PIN salah/i.test(out.error || "")) { lockUpload(); setMsg("PIN salah — upload ditolak, tidak ada data yang berubah. Masukkan PIN yang benar lalu coba lagi."); }
    else setMsg("Upload gagal: " + ((out && out.error) || "Apps Script tidak merespons"));
    return;
  }
  data.meta.filename = file.name;
  data.meta.uploadedAt = out.uploadedAt || new Date().toISOString();
  DATA = data;
  renderAll();
  setMsg("✅ Upload berhasil: " + out.orders + " order, " + (out.lines || lineCount).toLocaleString("id-ID") + " baris dari " + file.name + " tersimpan di Google Sheet.");
  await fetchLive();
  if (fileEl) fileEl.value = "";
}
/* --- end Excel parsing + upload --- */

/* ---------- Init ---------- */
function init() {
  applyTheme(getTheme());
  fillSelects();
  bindFilterInputs();
  $("#collapseBtn").addEventListener("click", () => $("#app").classList.toggle("collapsed"));
  $("#menuBtn").addEventListener("click", () => $("#app").classList.toggle("nav-open"));
  $("#scrim").addEventListener("click", () => $("#app").classList.remove("nav-open"));
  $("#themeBtn").addEventListener("click", () => { applyTheme(getTheme() === "dark" ? "light" : "dark"); renderCurrent(); });
  $("#refreshBtn").addEventListener("click", async () => {
    const ok = await fetchLive();
    if (!ok) {
      try {
        const res = await fetch("data.json", { cache: "no-store" });
        DATA = await res.json(); liveOk = false;
      } catch (e) { /* tetap tampilkan data lama */ }
    }
    renderAll();
  });
  $$(".theme-opt").forEach(b => b.addEventListener("click", () => { applyTheme(b.dataset.theme); renderCurrent(); }));
  $("#drawerClose").addEventListener("click", closeDrawer);
  $("#drawerScrim").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeDrawer(); });
  $("#viewOrderBtn").addEventListener("click", () => { masterView = "order"; renderMaster(); });
  $("#viewRowBtn").addEventListener("click", () => { masterView = "row"; renderMaster(); });
  const ub = $("#unlockUploadBtn"); if (ub) ub.addEventListener("click", unlockUpload);
  const lb = $("#lockUploadBtn"); if (lb) lb.addEventListener("click", lockUpload);
  const up = $("#uploadBtn"); if (up) up.addEventListener("click", uploadExcel);
  const pin = $("#uploadPin"); if (pin) pin.addEventListener("keydown", e => { if (e.key === "Enter") unlockUpload(); });
  const mq = $("#matQ"); if (mq) mq.addEventListener("input", () => { matQ = mq.value; matPage = 1; renderMatTable(); });
  const ms = $("#matStatus"); if (ms) ms.addEventListener("input", () => { matStatus = ms.value; matPage = 1; renderMatTable(); });
  const mc = $("#matClass"); if (mc) mc.addEventListener("input", () => { matClass = mc.value; matPage = 1; renderMatTable(); });
  refreshUploadPanel();
  renderCurrent();
}
applyTheme(getTheme());
loadData();
