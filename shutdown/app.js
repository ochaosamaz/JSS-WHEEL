/* Shutdown Control Center — JSS (redesign 2026-12-03).
 * Data layer dipertahankan dari app.js lama (baca data.json, live GET
 * Apps Script, 8 aksi POST PIN-gated, PIN hanya di memori sesi).
 * Yang berubah: render() — dashboard baru bertab (Overview / Scope /
 * Schedule / Today Job / Problem / Report Center) dengan konteks
 * shutdown terpilih yang sama di semua tab. Report (preview/PNG/Excel)
 * dipindah ke report.js sebagai komponen khusus.
 * Progress = rata-rata equal-weight % job, Math.round (BUKAN rasio
 * jumlah selesai). Duration otomatis = Est. Finish − Start.
 */
let DATA = null;
let shutdowns = [];
let currentKey = "DT2445";
let unlocked = false;
let sessionPin = "";
let lastSyncAt = null;
let lastSyncLive = false;
let lastReportKey = "";
/* Judul report: true = pengguna sudah mengetik sendiri di #shotTitle.
 * Selama false, judul mengikuti shutdown yang dipilih (default baru
 * saat ganti shutdown); kalau true, ketikan pengguna tidak pernah
 * ditimpa — termasuk saat ganti shutdown (verifikasi 2026-12-03:
 * tanpa ini, judul default DT2445 ikut ke report GR3050 + nama file
 * PNG-nya, padahal isi report sudah GR3050). */
let shotTitleDirty = false;
const CFG = window.SHUTDOWN_CONFIG || { APPS_SCRIPT_URL: "" };

function fmtDate(s) {
  if (!s) return "–";
  const d = new Date(s);
  return isNaN(d) ? s : d.toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
function fmtDateOnly(s) {
  if (!s) return "–";
  const d = new Date(s);
  return isNaN(d) ? s : d.toLocaleDateString("id-ID", { day: "2-digit", month: "long", year: "numeric" });
}
// Duration otomatis: Est. Finish − Start Date, dibulatkan ke jam.
// Nilai duration_hours yang tersimpan hanya jadi fallback kalau
// salah satu tanggal hilang / tidak bisa diparse.
function autoDurationHours(s) {
  if (!s || !s.start_datetime || !s.est_finish_datetime) return (s && s.duration_hours != null) ? s.duration_hours : null;
  const ms = new Date(s.est_finish_datetime) - new Date(s.start_datetime);
  if (isNaN(ms)) return (s.duration_hours != null) ? s.duration_hours : null;
  return Math.round(ms / 3600000);
}
function statusClass(v) { return v >= 100 ? "done" : v <= 0 ? "none" : "part"; }
function statusColor(v) { return v >= 100 ? "#16a34a" : v <= 0 ? "#dc2626" : "#ea580c"; }
function avg(jobs) {
  if (!jobs.length) return 0;
  return Math.round(jobs.reduce((a, j) => a + Number(j.status || 0), 0) / jobs.length);
}
function current() {
  return shutdowns.find(s => s.key === currentKey) || shutdowns[0];
}
function normalise(data) {
  // New shape: { shutdowns: [...] }. Legacy shape: single shutdown
  // at top level (unit/schedule/jobs) — wrap it as DT2445.
  let list = [];
  if (Array.isArray(data.shutdowns) && data.shutdowns.length) list = data.shutdowns;
  else if (data.unit && Array.isArray(data.jobs)) {
    list = [{
      key: (data.unit && data.unit.unit_code) || "DT2445",
      title: data.title || "Shutdown",
      unit: data.unit, schedule: data.schedule, jobs: data.jobs,
      problemPending: data.problemPending || { text: "", duration_hours: null },
      todayJobs: data.todayJobs || data.today_jobs || []
    }];
  }
  // Isi default supaya render tidak pecah kalau data live (dari
  // Sheet) tidak punya salah satu bagian — misal shutdown baru
  // tanpa job, atau tanpa problemPending (Sheet tidak punya kolomnya).
  return list.map(s => ({
    key: s.key,
    title: s.title || ("Shutdown " + s.key),
    unit: Object.assign({ model: "", unit_number: s.key, sn_unit: "", hm: "", hm_unit: "", unit_code: s.key }, s.unit || {}),
    schedule: Object.assign({ date_report: "", start_datetime: "", duration_hours: 0, est_finish_mode: "manual", est_finish_datetime: "", actual_finish_datetime: "", total_delay: 0 }, s.schedule || {}),
    problemPending: s.problemPending || { text: "", duration_hours: null },
    todayJobs: s.todayJobs || s.today_jobs || [],
    jobs: Array.isArray(s.jobs) ? s.jobs : []
  }));
}
function escHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function fmtHours(h) {
  if (h === null || h === undefined || isNaN(h)) return "–";
  const sign = h < 0 ? "−" : "";
  const abs = Math.abs(Math.round(h));
  const d = Math.floor(abs / 24), hh = abs % 24;
  if (d > 0) return sign + d + " hari " + hh + " jam";
  return sign + abs + " jam";
}

/* ---------- Tema (mekanisme sama dengan hub) ---------- */
function getTheme() { try { const t = localStorage.getItem("hub-theme"); return (t === "light" || t === "dark") ? t : "dark"; } catch (e) { return "dark"; } }
function applyTheme(t) {
  document.documentElement.setAttribute("data-theme", t);
  try { localStorage.setItem("hub-theme", t); } catch (e) {}
  const b = document.getElementById("themeBtn");
  if (b) b.textContent = t === "dark" ? "☾" : "☀";
  document.querySelectorAll(".theme-opt").forEach(x => x.classList.toggle("active", x.dataset.themeOpt === t));
}
function toggleTheme() { applyTheme(getTheme() === "dark" ? "light" : "dark"); }

/* ---------- Tabs (konteks shutdown terpilih TIDAK pernah direset) ---------- */
let activeTab = "overview";
function showTab(name) {
  if (!document.getElementById("tab-" + name)) name = "overview";
  activeTab = name;
  document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".tab-panel").forEach(p => { p.hidden = (p.id !== "tab-" + name); });
  try { history.replaceState(null, "", "#/" + name); } catch (e) {}
  if (name === "report") { renderReportPreview(current(), reportOpts()); updateReportNote(); }
}
function tabFromHash() {
  const m = (location.hash || "").match(/^#\/(\w+)/);
  return m ? m[1] : "overview";
}

/* ---------- Sync ---------- */
function setSyncNote(text, live) {
  const note = document.getElementById("syncNote");
  if (note) { note.textContent = text; note.classList.toggle("live", !!live); }
  const st = document.getElementById("syncText");
  if (st) st.textContent = text;
  const mini = document.getElementById("syncMini");
  if (mini) mini.textContent = text;
  const dot = document.getElementById("syncDot");
  if (dot) dot.className = "sync-dot" + (live ? " live" : " part");
  const lu = document.getElementById("lastUpdate");
  if (lu) lu.textContent = lastSyncAt
    ? "Update terakhir: " + lastSyncAt.toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "—";
  lastSyncLive = !!live;
}

async function loadData() {
  const note = document.getElementById("syncNote");
  try {
    const res = await fetch("data.json", { cache: "no-store" });
    DATA = await res.json();
  } catch (e) {
    setSyncNote("Gagal memuat data.json. Periksa apakah file data.json ada di folder yang sama.", false);
    return;
  }
  shutdowns = normalise(DATA);
  if (!shutdowns.length) {
    setSyncNote("data.json tidak berisi shutdown apa pun.", false);
    return;
  }
  currentKey = DATA.default_shutdown_key || shutdowns[0].key;
  if (!shutdowns.some(s => s.key === currentKey)) currentKey = shutdowns[0].key;
  buildSelector();
  await fetchLiveAll();
  render();
}

// Ambil SEMUA shutdown dari Sheet (doGet tanpa shutdownKey), supaya
// shutdown yang dibuat dari situs publik langsung tampil meski
// data.json belum punya datanya. Problem/Pending (kolom O/P) dan
// Total Delay (kolom Q) dibaca dari tab Shutdowns; kalau live
// kosong, nilai dipertahankan dari snapshot data.json.
async function fetchLiveAll() {
  if (!CFG.APPS_SCRIPT_URL) {
    setSyncNote("Live sync belum aktif — menampilkan snapshot data.json. Update tersimpan lokal saja sampai APPS_SCRIPT_URL di config.js diisi setelah deploy Apps Script.", false);
    return false;
  }
  try {
    const r = await fetch(CFG.APPS_SCRIPT_URL + "?action=get", { cache: "no-store" });
    const live = await r.json();
    if (live && live.ok && Array.isArray(live.shutdowns)) {
      const merged = normalise({ shutdowns: live.shutdowns }).map(s => {
        const old = shutdowns.find(o => o.key === s.key || o.unit.unit_number === s.unit.unit_number);
        if (old) {
          if (!s.problemPending.text && old.problemPending.text) s.problemPending = old.problemPending;
          if (!(s.schedule.total_delay > 0) && old.schedule.total_delay) s.schedule.total_delay = old.schedule.total_delay;
        }
        return s;
      });
      shutdowns = merged;
      if (shutdowns.length) {
        if (!shutdowns.some(s => s.key === currentKey)) currentKey = shutdowns[0].key;
      } else {
        // Sheet kosong (misal shutdown terakhir baru dihapus):
        // jangan pertahankan snapshot data.json, tampilkan empty state.
        currentKey = "";
      }
      buildSelector();
      lastSyncAt = new Date();
      setSyncNote(shutdowns.length
        ? "Live sync aktif: data dibaca dari Google Sheet."
        : "Live sync aktif: tidak ada shutdown di Sheet — buat baru lewat + Shutdown Baru.", true);
      return true;
    }
    setSyncNote("Apps Script merespons tapi data live tidak tersedia — menampilkan snapshot data.json.", false);
    return false;
  } catch (e) {
    setSyncNote("Live sync belum aktif / Apps Script tidak merespons — menampilkan snapshot data.json. Isi APPS_SCRIPT_URL di config.js setelah deploy Apps Script.", false);
    return false;
  }
}

function buildSelector() {
  const sel = document.getElementById("shutdownSelect");
  // Label memakai Unit Number (DT2445), bukan Key Sheet-nya
  // ("DT2445-1") — value tetap key agar cocok dengan kolom Sheet.
  sel.innerHTML = shutdowns.map(s =>
    `<option value="${escHtml(s.key)}">${escHtml(s.unit.unit_number)} — ${escHtml(s.unit.model)} (${s.jobs.length} job)</option>`).join("");
  sel.value = currentKey;
}

async function fetchLive() {
  if (!CFG.APPS_SCRIPT_URL) {
    setSyncNote("Live sync belum aktif — menampilkan snapshot data.json. Update tersimpan lokal saja sampai APPS_SCRIPT_URL di config.js diisi setelah deploy Apps Script.", false);
    return;
  }
  try {
    const url = CFG.APPS_SCRIPT_URL + "?action=get&shutdownKey=" + encodeURIComponent(currentKey);
    const r = await fetch(url, { cache: "no-store" });
    const live = await r.json();
    if (live && live.ok) {
      // Accept: {shutdowns:[...]}, {jobs:[...]} for this shutdown,
      // or legacy {jobs, unit, schedule}.
      if (Array.isArray(live.shutdowns) && live.shutdowns.length) {
        shutdowns = normalise({ shutdowns: live.shutdowns });
        buildSelector();
      } else if (Array.isArray(live.jobs)) {
        const cur = current();
        cur.jobs = live.jobs;
        if (live.unit) cur.unit = live.unit;
        if (live.schedule) cur.schedule = live.schedule;
      }
      lastSyncAt = new Date();
      setSyncNote("Live sync aktif: data dibaca dari Google Sheet.", true);
    } else {
      setSyncNote("Apps Script merespons tapi data live tidak tersedia — menampilkan snapshot data.json.", false);
    }
  } catch (e) {
    setSyncNote("Live sync belum aktif / Apps Script tidak merespons — menampilkan snapshot data.json. Isi APPS_SCRIPT_URL di config.js setelah deploy Apps Script.", false);
  }
}

/* ---------- Render ---------- */
function jobCounts(jobs) {
  return {
    done: jobs.filter(j => j.status >= 100).length,
    part: jobs.filter(j => j.status > 0 && j.status < 100).length,
    none: jobs.filter(j => j.status <= 0).length
  };
}
function todayTotalHours(today) {
  return (today || []).reduce((a, t) => {
    const d = typeof t === "object" ? Number(t.duration_hours ?? t.duration ?? 0) : 0;
    return a + (isNaN(d) ? 0 : d);
  }, 0);
}
function reportOpts() {
  const titleEl = document.getElementById("shotTitle");
  const dateEl = document.getElementById("reportDateInput");
  const modeEl = document.getElementById("reportMode");
  const sizeEl = document.getElementById("pngSize");
  return {
    mode: modeEl ? modeEl.value : "full",
    title: titleEl ? titleEl.value : "",
    reportDate: dateEl ? dateEl.value : "",
    pngWidth: sizeEl ? Number(sizeEl.value) : 1920,
    liveNote: lastSyncLive ? "Live dari Google Sheet" : "Snapshot data.json"
  };
}
/* Label header preview Report Center — selalu ikut mode + shutdown
 * terpilih. Dipanggil dari render() DAN saat Mode Report diganti,
 * supaya label tidak basi (sebelumnya hanya di-render(), jadi ganti
 * Mode A/B tidak mengubah label). */
function updateReportNote() {
  const el = document.getElementById("reportPreviewNote");
  if (!el) return;
  const cur = current();
  if (!cur) { el.textContent = ""; return; }
  el.textContent =
    (reportOpts().mode === "summary" ? "Mode A — Executive Summary" : "Mode B — Full Shutdown Report") +
    " · " + cur.unit.unit_number + " · " + avg(cur.jobs || []) + "%";
}

function render() {
  const cur = current();
  if (!cur) {
    // Empty state: tidak ada shutdown sama sekali (misal yang
    // terakhir baru dihapus). Kosongkan tampilan, jangan biarkan
    // report shutdown lama tertinggal di layar.
    document.title = "Belum ada shutdown | ECIEL OPS";
    document.getElementById("reportTitle").textContent = "Belum ada shutdown";
    document.getElementById("reportSubtitle").textContent = "Buat shutdown baru lewat + Shutdown Baru di atas (butuh PIN).";
    document.getElementById("crumbs").textContent = "Operations Overview / JSS Shutdown / —";
    document.getElementById("shutdownSelect").value = "";
    document.getElementById("projectMeta").innerHTML = "";
    document.getElementById("kpiGrid").innerHTML = "";
    document.getElementById("scopeTitle").textContent = "Scope of Job";
    document.getElementById("pageFooter").textContent = "Belum ada shutdown · Sumber data utama: Google Sheet “Shutdown DT2445”";
    document.getElementById("unitRows").innerHTML = "";
    document.getElementById("scheduleRows").innerHTML = "";
    document.getElementById("scheduleDetailRows").innerHTML = "";
    document.getElementById("timelineWrap").innerHTML = '<div class="empty">Belum ada shutdown.</div>';
    document.getElementById("ganttWrap").innerHTML = '<div class="empty">Belum ada shutdown.</div>';
    document.getElementById("ganttRange").textContent = "";
    document.getElementById("ganttSkipped").textContent = "";
    document.getElementById("totalPct").textContent = "–";
    document.getElementById("totalBar").style.width = "0%";
    document.getElementById("totalText").textContent = "Belum ada shutdown — buat baru lewat + Shutdown Baru.";
    document.getElementById("donutText").textContent = "–";
    const C = 2 * Math.PI * 48;
    ["donutDone", "donutPart", "donutNone"].forEach(id =>
      document.getElementById(id).setAttribute("stroke-dasharray", "0 " + C));
    document.getElementById("legDone").textContent = "Selesai 100% — 0 job";
    document.getElementById("legPart").textContent = "Berjalan 1–99% — 0 job";
    document.getElementById("legNone").textContent = "Belum mulai 0% — 0 job";
    document.getElementById("problemText").textContent = "–";
    document.getElementById("problemDuration").textContent = "–";
    document.getElementById("totalDelay").textContent = "0";
    document.getElementById("todayJobRows").innerHTML = "<tr><td>–</td><td>–</td></tr>";
    document.getElementById("todayJobTotal").textContent = "0 jam";
    document.getElementById("todayTotal").textContent = "—";
    document.getElementById("scopeCount").textContent = "";
    document.getElementById("ovProgressNote").textContent = "";
    document.getElementById("elapsedVal").textContent = "–";
    document.getElementById("remainingVal").textContent = "–";
    document.getElementById("durationVal").textContent = "–";
    const pill0 = document.getElementById("problemStatusPill");
    pill0.textContent = "—"; pill0.className = "pill";
    document.getElementById("problemMeta").innerHTML = "";
    document.getElementById("jobList").innerHTML =
      "<p class=\"note\">Belum ada shutdown. Buat shutdown baru lewat tombol + Shutdown Baru di atas (butuh PIN).</p>";
    document.getElementById("ovProblem").innerHTML = '<p class="note">Belum ada shutdown.</p>';
    document.getElementById("ovToday").innerHTML = '<p class="note">Belum ada shutdown.</p>';
    document.getElementById("ovScope").innerHTML = "";
    renderReportPreview(null, reportOpts());
    updateReportNote();
    setShotTitleDefault();
    refreshAddUI();
    return;
  }
  const u = cur.unit, s = cur.schedule, jobs = cur.jobs || [];
  const pp = cur.problemPending || { text: "", duration_hours: null };
  const today = cur.todayJobs || [];
  const total = avg(jobs);
  const { done, part, none } = jobCounts(jobs);
  const dur = autoDurationHours(s);
  const tTotal = todayTotalHours(today);

  document.title = (cur.title || ("Shutdown " + cur.key)) + " | ECIEL OPS";
  document.getElementById("reportTitle").textContent = cur.title || ("Shutdown " + cur.key);
  document.getElementById("reportSubtitle").textContent =
    "Unit " + u.model + " · " + u.unit_number + " · SN " + u.sn_unit;
  document.getElementById("crumbs").textContent =
    "Operations Overview / JSS Shutdown / " + u.unit_number;
  document.getElementById("shutdownSelect").value = cur.key;
  document.getElementById("scopeTitle").textContent = "Scope of Job " + u.unit_code;
  document.getElementById("pageFooter").textContent =
    "Shutdown " + cur.key + " · Date Report " + fmtDateOnly(s.date_report) +
    " · Sumber data utama: Google Sheet “Shutdown DT2445” · Unit: " + u.unit_number;

  // Project meta chips (semua dari data — tidak ada yang hardcode)
  const projStatus = total >= 100 ? "Selesai" : done > 0 || part > 0 ? "Berjalan" : "Belum mulai";
  document.getElementById("projectMeta").innerHTML = [
    ["Equipment No", u.unit_number],
    ["Model", u.model],
    ["Judul", cur.title || ("Shutdown " + cur.key)],
    ["Total Job", jobs.length + " job"],
    ["Progress", total + "%"],
    ["Status", projStatus]
  ].map(([k, v]) => `<span class="chip">${escHtml(k)}: <b>${escHtml(String(v))}</b></span>`).join("");

  // KPI Overview — 8 kartu, semua dari data nyata
  const kpis = [
    ["Overall Progress", total + "%", "rata-rata % semua job", "var(--module)"],
    ["Total Plan Jobs", String(jobs.length), "job di Scope of Job", "var(--module)"],
    ["Completed", String(done), "job 100%", "var(--green)"],
    ["In Progress", String(part), "job 1–99%", "var(--accent)"],
    ["Not Started", String(none), "job 0%", "var(--dim)"],
    ["Planned Duration", dur === null || dur === undefined ? "–" : dur + " jam", "Est. Finish − Start (otomatis)", "var(--info)"],
    ["Total Delay", (s.total_delay ?? 0) + " jam", "Problem / Pending", "var(--accent)"],
    ["Estimated Finish", fmtDate(s.est_finish_datetime), "target manual", "var(--teal)"]
  ];
  document.getElementById("kpiGrid").innerHTML = kpis.map(([l, v, sub, c]) =>
    `<div class="kpi" style="--kc:${c}"><div class="l">${escHtml(l)}</div><div class="v">${escHtml(v)}</div><div class="s">${escHtml(sub)}</div></div>`).join("");

  // Overall progress + donut (donut = JUMLAH job, bukan rata-rata %)
  document.getElementById("totalPct").textContent = total + "%";
  document.getElementById("totalBar").style.width = total + "%";
  document.getElementById("totalText").textContent = `${done} selesai · ${part} berjalan · ${none} belum mulai · dari ${jobs.length} Plan Job`;
  document.getElementById("ovProgressNote").textContent = jobs.length + " job · rata-rata " + total + "%";
  document.getElementById("donutText").textContent = total + "%";
  const C = 2 * Math.PI * 48;
  const seg = (n) => jobs.length ? (n / jobs.length) * C : 0;
  const dDone = document.getElementById("donutDone"), dPart = document.getElementById("donutPart"), dNone = document.getElementById("donutNone");
  dDone.setAttribute("stroke-dasharray", `${seg(done)} ${C - seg(done)}`);
  dPart.setAttribute("stroke-dasharray", `${seg(part)} ${C - seg(part)}`);
  dPart.setAttribute("stroke-dashoffset", String(-seg(done)));
  dNone.setAttribute("stroke-dasharray", `${seg(none)} ${C - seg(none)}`);
  dNone.setAttribute("stroke-dashoffset", String(-seg(done) - seg(part)));
  document.getElementById("legDone").textContent = `Selesai 100% — ${done} job`;
  document.getElementById("legPart").textContent = `Berjalan 1–99% — ${part} job`;
  document.getElementById("legNone").textContent = `Belum mulai 0% — ${none} job`;

  // Unit Information — HM dan HM Unit keduanya ditampilkan dengan
  // label aslinya (artinya tidak terdokumentasi — jangan digabung).
  const kv = (k, v) => `<tr><td>${escHtml(k)}</td><td>${escHtml(String(v ?? "–"))}</td></tr>`;
  document.getElementById("unitRows").innerHTML =
    kv("Model", u.model) + kv("Unit Number", u.unit_number) + kv("SN Unit", u.sn_unit) +
    kv("HM", u.hm) + kv("HM Unit", u.hm_unit) + kv("Unit Code", u.unit_code);
  const schedRows = [
    ["Date Report", fmtDateOnly(s.date_report)],
    ["Start Date", fmtDate(s.start_datetime)],
    ["Duration", (dur ?? "–") + " jam"],
    ["Est. Finish", fmtDate(s.est_finish_datetime)],
    ["Actual Finish", s.actual_finish_datetime ? fmtDate(s.actual_finish_datetime) : "–"]
  ];
  document.getElementById("scheduleRows").innerHTML =
    schedRows.map(([k, v]) => `<tr><td>${escHtml(k)}</td><td>${escHtml(v)}</td></tr>`).join("");
  document.getElementById("scheduleDetailRows").innerHTML =
    [["Date Report", fmtDateOnly(s.date_report)], ["Unit Code", u.unit_code], ["HM Unit", u.hm_unit],
     ["Start Date", fmtDate(s.start_datetime)], ["Duration", (dur ?? "–") + " jam"],
     ["Est. Finish", fmtDate(s.est_finish_datetime)],
     ["Actual Finish", s.actual_finish_datetime ? fmtDate(s.actual_finish_datetime) : "–"]]
    .map(([k, v]) => `<tr><td>${escHtml(k)}</td><td>${escHtml(v)}</td></tr>`).join("");

  // Timeline proyek + elapsed / remaining (waktu kalender saja)
  renderTimeline(cur);
  // Gantt per unit — semua shutdown dalam satu timeline.
  renderGantt();
  const now = Date.now();
  const startMs = s.start_datetime ? new Date(s.start_datetime).getTime() : NaN;
  const estMs = s.est_finish_datetime ? new Date(s.est_finish_datetime).getTime() : NaN;
  document.getElementById("elapsedVal").textContent =
    isNaN(startMs) ? "–" : (now < startMs ? "Belum mulai" : fmtHours((now - startMs) / 3600000));
  document.getElementById("remainingVal").textContent =
    isNaN(estMs) ? "–" : (now > estMs ? "Lewat Est. Finish " + fmtHours((now - estMs) / 3600000) : fmtHours((estMs - now) / 3600000));
  document.getElementById("durationVal").textContent = (dur ?? "–") + (dur === null || dur === undefined ? "" : " jam");

  // Problem / Pending
  const ppDurMissing = pp.duration_hours === null || pp.duration_hours === undefined || pp.duration_hours === "";
  document.getElementById("problemText").textContent = pp.text || "–";
  document.getElementById("problemDuration").textContent = ppDurMissing ? "durasi belum dicatat" : String(pp.duration_hours);
  document.getElementById("totalDelay").textContent = (s.total_delay ?? 0) + "";
  const pill = document.getElementById("problemStatusPill");
  if (pp.text) { pill.textContent = "Pending"; pill.className = "pill pending"; }
  else { pill.textContent = "Tidak ada problem"; pill.className = "pill clear"; }
  document.getElementById("problemMeta").innerHTML = [
    ["Related Job", "— (tidak ada kolom terkait di data sumber)"],
    ["Duration", ppDurMissing ? "durasi belum dicatat" : pp.duration_hours + " jam"],
    ["Total Delay", (s.total_delay ?? 0) + " jam"],
    ["Resolution Status", pp.text ? "Pending" : "Tidak ada problem"]
  ].map(([k, v]) => `<div><dt>${escHtml(k)}</dt><dd>${escHtml(String(v))}</dd></div>`).join("");
  document.getElementById("ovProblem").innerHTML = pp.text
    ? `<p style="margin:0 0 6px"><b>${escHtml(pp.text)}</b></p><p class="note" style="margin:0">Duration: ${ppDurMissing ? "durasi belum dicatat" : escHtml(String(pp.duration_hours)) + " jam"} · Total Delay: ${s.total_delay ?? 0} jam · Status: Pending</p>`
    : '<p class="note" style="margin:0">Tidak ada Problem / Pending yang tercantum.</p>';

  // Today Job (+ total listed duration — jumlah durasi tercantum saja)
  document.getElementById("todayJobRows").innerHTML = today.length
    ? today.map(t => {
        const name = typeof t === "string" ? t : (t.name || t.job || "");
        const durV = typeof t === "object" ? (t.duration_hours ?? t.duration ?? "–") : "–";
        const del = unlocked
          ? ` <button type="button" class="today-del" data-today-name="${escHtml(name)}" title="Hapus Today Job ini">✕</button>`
          : "";
        return `<tr><td>${escHtml(name)}${del}</td><td>${escHtml(String(durV))}</td></tr>`;
      }).join("")
    : `<tr><td>–</td><td>–</td></tr>`;
  document.getElementById("todayJobTotal").textContent = tTotal + " jam";
  document.getElementById("todayTotal").textContent = today.length + " Today Job · total listed duration " + tTotal + " jam";
  document.getElementById("ovToday").innerHTML = today.length
    ? `<ul style="margin:0;padding-left:18px">${today.map(t => {
        const name = typeof t === "string" ? t : (t.name || t.job || "");
        const durV = typeof t === "object" ? (t.duration_hours ?? t.duration ?? "–") : "–";
        return `<li>${escHtml(name)} — ${escHtml(String(durV))} jam</li>`;
      }).join("")}</ul><p class="note" style="margin:8px 0 0">Total listed duration: ${tTotal} jam</p>`
    : '<p class="note" style="margin:0">Tidak ada Today Job.</p>';
  document.querySelectorAll(".today-del").forEach(b =>
    b.addEventListener("click", () => deleteTodayJob(b.dataset.todayName)));

  // Isi form Problem/Pending dengan nilai saat ini (supaya tinggal edit).
  const ppText = document.getElementById("ppText");
  if (ppText && document.activeElement !== ppText) ppText.value = pp.text || "";
  const ppDur = document.getElementById("ppDuration");
  if (ppDur && document.activeElement !== ppDur) ppDur.value = (pp.duration_hours ?? "");
  const ppDelay = document.getElementById("ppTotalDelay");
  if (ppDelay && document.activeElement !== ppDelay) ppDelay.value = (s.total_delay ?? 0);

  // Isi form Edit Info & Jadwal dengan nilai saat ini, selama form
  // terbuka dan pengguna tidak sedang mengetik di dalamnya.
  const editForm = document.getElementById("editInfoForm");
  if (editForm && !editForm.hidden && !editForm.contains(document.activeElement)) fillEditInfoForm();

  // Scope preview (Overview): 5 job pertama + sisanya diringkas
  const preview = jobs.slice(0, 5);
  document.getElementById("ovScope").innerHTML = jobs.length
    ? `<table class="report-table"><thead><tr><th>No</th><th>IR</th><th>Job</th><th>Status</th></tr></thead><tbody>${
        preview.map(j => `<tr><td>${j.id}</td><td>${escHtml(j.ir || "–")}</td><td>${escHtml(j.name)}</td><td><span class="status ${statusClass(j.status)}">${j.status}%</span></td></tr>`).join("")
      }</tbody></table>${jobs.length > 5 ? `<p class="note" style="margin:8px 0 0">+ ${jobs.length - 5} job lagi — buka tab Scope of Job untuk daftar lengkap.</p>` : ""}`
    : '<p class="note" style="margin:0">Belum ada job.</p>';

  renderJobs();
  // Report Center: Report Date mengikuti shutdown yang dipilih
  // (hanya di-reset saat ganti shutdown, bukan saat render biasa).
  if (lastReportKey !== cur.key) {
    lastReportKey = cur.key;
    const rd = document.getElementById("reportDateInput");
    if (rd) rd.value = (s.date_report || "").slice(0, 10);
    // Judul default ikut ganti shutdown — kecuali pengguna sudah
    // mengetik judul sendiri (shotTitleDirty). Kosongkan dulu supaya
    // setShotTitleDefault() di bawah mengisi default shutdown baru.
    if (!shotTitleDirty) {
      const ti = document.getElementById("shotTitle");
      if (ti) ti.value = "";
    }
  }
  renderReportPreview(cur, reportOpts());
  updateReportNote();
  setShotTitleDefault();
  refreshAddUI();
}

/* Timeline tingkat proyek: Start → Report Date → Est. Finish →
 * Actual Finish (jika ada). TIDAK ada Gantt per job — data sumber
 * tidak punya tanggal per job. Fill = waktu kalender yang berjalan. */
function renderTimeline(cur) {
  const wrap = document.getElementById("timelineWrap");
  const s = cur.schedule;
  const startMs = s.start_datetime ? new Date(s.start_datetime).getTime() : NaN;
  const estMs = s.est_finish_datetime ? new Date(s.est_finish_datetime).getTime() : NaN;
  const repMs = s.date_report ? new Date(s.date_report.length > 10 ? s.date_report : s.date_report + "T00:00:00").getTime() : NaN;
  const actMs = s.actual_finish_datetime ? new Date(s.actual_finish_datetime).getTime() : NaN;
  if (isNaN(startMs) || isNaN(estMs) || estMs <= startMs) {
    wrap.innerHTML = '<div class="empty">Timeline tidak bisa digambar — Start / Est. Finish tidak lengkap atau tidak valid.</div>';
    return;
  }
  let endMs = estMs;
  if (!isNaN(actMs) && actMs > endMs) endMs = actMs;
  const pos = (ms) => Math.max(0, Math.min(100, (ms - startMs) / (endMs - startMs) * 100));
  const now = Date.now();
  const fillPct = Math.max(0, Math.min(100, (now - startMs) / (endMs - startMs) * 100));
  const marker = (ms, cls, label, sub) => {
    const p = pos(ms);
    // Marker di ujung (0% / 100%) tidak boleh terpotong: label rata kiri/
    // kanan supaya tetap di dalam kartu (verifikasi 2026-12-03: label
    // Start & Est. Finish terpotong 51px di kedua sisi).
    const edge = p <= 0 ? " edge-l" : p >= 100 ? " edge-r" : "";
    return `<div class="timeline-marker ${cls}${edge}" style="left:${p}%"><div class="mk"></div><b>${escHtml(label)}</b><span>${escHtml(sub)}</span></div>`;
  };
  wrap.innerHTML = `<div class="timeline" role="img" aria-label="Timeline proyek">
    <div class="timeline-track"><div class="timeline-fill" style="width:${fillPct}%" title="Waktu kalender berjalan"></div></div>
    ${marker(startMs, "", "Start", fmtDate(s.start_datetime))}
    ${!isNaN(repMs) ? marker(repMs, "report", "Report Date", fmtDateOnly(s.date_report)) : ""}
    ${marker(estMs, "", "Est. Finish", fmtDate(s.est_finish_datetime))}
    ${!isNaN(actMs) ? marker(actMs, "actual", "Actual Finish", fmtDate(s.actual_finish_datetime)) : ""}
    <div class="timeline-ends"><span>${escHtml(fmtDate(s.start_datetime))}</span><span>${escHtml(fmtDate(s.est_finish_datetime))}</span></div>
  </div>
  <p class="note" style="margin:6px 0 0">Garis biru = waktu kalender yang sudah berjalan dari Start sampai hari ini — bukan progress pekerjaan (progress pekerjaan = rata-rata % job di atas).</p>`;
}

/* ---------- Gantt: satu bar per unit (tingkat proyek) ----------
 * Bar = Start → Est. Finish (atau Actual Finish kalau sudah ada).
 * Isi bar = progress pekerjaan (rata-rata % job, sama seperti KPI).
 * TIDAK ada bar per job — data sumber tidak punya tanggal per job.
 * Unit yang lewat Est. Finish tanpa Actual Finish ditandai merah. */
function renderGantt() {
  const wrap = document.getElementById("ganttWrap");
  const rangeEl = document.getElementById("ganttRange");
  const skippedEl = document.getElementById("ganttSkipped");
  if (!wrap) return;
  const DAY = 86400000;
  const dayStart = (ms) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  const fmtTick = (ms) => new Date(ms).toLocaleDateString("id-ID", { day: "2-digit", month: "short" });
  const rows = [], skipped = [];
  (shutdowns || []).forEach(s => {
    const sch = s.schedule || {};
    const startMs = sch.start_datetime ? new Date(sch.start_datetime).getTime() : NaN;
    const estMs = sch.est_finish_datetime ? new Date(sch.est_finish_datetime).getTime() : NaN;
    const actMs = sch.actual_finish_datetime ? new Date(sch.actual_finish_datetime).getTime() : NaN;
    if (isNaN(startMs) || isNaN(estMs) || estMs <= startMs) { skipped.push(s); return; }
    const jobs = s.jobs || [];
    rows.push({
      s, startMs, estMs, actMs,
      prog: avg(jobs),
      done: jobs.filter(j => Number(j.status) >= 100).length,
      total: jobs.length,
      dur: autoDurationHours(sch)
    });
  });
  rows.sort((a, b) => a.startMs - b.startMs);
  if (!rows.length) {
    wrap.innerHTML = '<div class="empty">Gantt tidak bisa digambar — belum ada shutdown dengan Start / Est. Finish yang valid.</div>';
    if (rangeEl) rangeEl.textContent = "";
    if (skippedEl) skippedEl.textContent = "";
    return;
  }
  const now = Date.now();
  const minStart = Math.min(...rows.map(r => r.startMs));
  const maxDataEnd = Math.max(...rows.map(r => Math.max(r.estMs, isNaN(r.actMs) ? 0 : r.actMs)));
  const rangeStart = dayStart(minStart);
  const rangeEnd = dayStart(Math.max(maxDataEnd, now)) + 2 * DAY; // +1 hari napas setelah hari terakhir
  const span = rangeEnd - rangeStart;
  const pos = (ms) => Math.max(0, Math.min(100, (ms - rangeStart) / span * 100));
  const spanDays = span / DAY;
  // Tick: harian kalau rentang <= 31 hari, mingguan <= 90 hari, bulanan kalau lebih.
  const ticks = [];
  if (spanDays <= 31) {
    for (let t = rangeStart; t < rangeEnd; t += DAY) ticks.push(t);
  } else if (spanDays <= 90) {
    for (let t = rangeStart; t < rangeEnd; t += 7 * DAY) ticks.push(t);
  } else {
    const d0 = new Date(rangeStart);
    for (let y = d0.getFullYear(), m = d0.getMonth(); ; m++) {
      const t = new Date(y, m, 1).getTime();
      if (t >= rangeEnd) break;
      if (t >= rangeStart) ticks.push(t);
      if (m === 11) { y++; m = -1; }
    }
  }
  // Garis grid di tiap baris; label tanggal hanya di header (biar tidak berulang di tiap baris).
  const gridHtml = ticks.map(t => `<div class="g-grid" style="left:${pos(t)}%"></div>`).join("");
  const headHtml = ticks.map(t =>
    `<div class="g-grid" style="left:${pos(t)}%"></div><div class="g-tick" style="left:${pos(t)}%">${escHtml(fmtTick(t))}</div>`).join("");
  const todayHtml = (now >= rangeStart && now <= rangeEnd)
    ? `<div class="g-today" style="left:${pos(now)}%" title="Hari ini — ${escHtml(fmtDateOnly(new Date(now).toISOString()))}"></div>`
    : "";
  const todayTag = (now >= rangeStart && now <= rangeEnd)
    ? `<div class="g-today-tag" style="left:${pos(now)}%">Hari ini</div>` : "";
  const body = rows.map(r => {
    const u = r.s.unit || {};
    const finished = !isNaN(r.actMs);
    const overdue = !finished && now > r.estMs;
    const endMs = finished ? r.actMs : r.estMs;
    const left = pos(r.startMs);
    const width = Math.max(pos(endMs) - left, 0.8);
    const fillCls = r.prog <= 0 ? "zero" : "";
    const barCls = "g-bar" + (finished ? " finished" : "") + (overdue ? " overdue" : "");
    const overdueHtml = overdue
      ? `<div class="g-overdue" style="left:${pos(r.estMs)}%;width:${Math.max(pos(Math.min(now, rangeEnd)) - pos(r.estMs), 0.5)}%" title="Lewat Est. Finish ${escHtml(fmtHours((now - r.estMs) / 3600000))}"></div>`
      : "";
    const actHtml = finished
      ? `<div class="g-actual" style="left:${pos(r.actMs)}%" title="Actual Finish ${escHtml(fmtDate(r.s.schedule.actual_finish_datetime))}"></div>`
      : "";
    const estTick = finished
      ? `<div class="g-est" style="left:${pos(r.estMs)}%" title="Est. Finish ${escHtml(fmtDate(r.s.schedule.est_finish_datetime))}"></div>`
      : "";
    const dates = fmtDateOnly(r.s.schedule.start_datetime) + " → " + fmtDateOnly(finished ? r.s.schedule.actual_finish_datetime : r.s.schedule.est_finish_datetime);
    const pctLabel = r.prog + "%";
    return `<div class="g-row">
      <div class="g-label">
        <b>${escHtml(u.unit_number || r.s.key)}</b>
        <span class="g-sub">${escHtml([u.model, r.s.title].filter(Boolean).join(" · "))}</span>
        <div class="g-meta">${escHtml(dates)} · ${r.dur === null || r.dur === undefined ? "–" : r.dur + " jam"} · <b>${pctLabel}</b> · ${r.done}/${r.total} job selesai</div>
        ${overdue ? `<span class="g-tag-overdue">Terlambat ${escHtml(fmtHours((now - r.estMs) / 3600000))}</span>` : ""}
        ${finished ? `<span class="g-tag-done">Selesai</span>` : ""}
      </div>
      <div class="g-chart" title="${escHtml((u.unit_number || r.s.key) + " — " + dates + " · " + pctLabel + " · " + r.done + "/" + r.total + " job selesai")}">
        ${gridHtml}${todayHtml}${overdueHtml}
        <div class="${barCls}" style="left:${left}%;width:${width}%">
          <div class="g-fill ${fillCls}" style="width:${r.prog}%"></div>
          ${width > 14 ? `<span class="g-pct">${pctLabel}</span>` : ""}
        </div>
        ${width <= 14 ? `<span class="g-pct-out" style="left:${Math.min(left + width + 1, 94)}%">${pctLabel}</span>` : ""}
        ${estTick}${actHtml}
      </div>
    </div>`;
  }).join("");
  wrap.innerHTML = `<div class="gantt">
    <div class="g-head"><div class="g-head-label">Unit</div><div class="g-head-chart">${headHtml}${todayTag}</div></div>
    ${body}
  </div>`;
  if (rangeEl) rangeEl.textContent = fmtDateOnly(minStart) + " → " + fmtDateOnly(maxDataEnd);
  if (skippedEl) skippedEl.textContent = skipped.length
    ? "Tidak tampil di Gantt (Start / Est. Finish belum lengkap): " + skipped.map(s => (s.unit && s.unit.unit_number) || s.key).join(", ") + "."
    : "";
}

/* ---------- Scope of Job: search / filter / sort / kolom ---------- */
function scopeFilteredJobs() {
  const cur = current();
  const jobs = (cur && cur.jobs) || [];
  const q = (document.getElementById("scopeSearch").value || "").trim().toLowerCase();
  const f = document.getElementById("scopeFilter").value;
  const sort = document.getElementById("scopeSort").value;
  let list = jobs.filter(j => {
    if (q && !(String(j.name || "").toLowerCase().includes(q) || String(j.ir || "").toLowerCase().includes(q))) return false;
    if (f === "done") return j.status >= 100;
    if (f === "part") return j.status > 0 && j.status < 100;
    if (f === "none") return j.status <= 0;
    if (f === "with-ir") return !!(j.ir || "").trim();
    if (f === "without-ir") return !(j.ir || "").trim();
    return true;
  });
  if (sort === "pct-desc") list = [...list].sort((a, b) => b.status - a.status);
  else if (sort === "pct-asc") list = [...list].sort((a, b) => a.status - b.status);
  else if (sort === "name") list = [...list].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  // "orig": urutan asli dari Sheet (id 1..n) — jangan di-sort ulang.
  return list;
}
function renderJobs() {
  const host = document.getElementById("jobList");
  const cur = current();
  const jobs = (cur && cur.jobs) || [];
  const list = scopeFilteredJobs();
  const showIr = document.getElementById("colIr").checked;
  const showKind = document.getElementById("colKind").checked;
  const showBar = document.getElementById("colBar").checked;
  document.getElementById("scopeCount").textContent =
    list.length + " dari " + jobs.length + " job" + (list.length !== jobs.length ? " (difilter)" : "");
  document.getElementById("scopeEmpty").hidden = list.length > 0;
  host.innerHTML = list.map((j) => `
    <article class="job${showIr ? "" : " hide-col-ir"}${showKind ? "" : " hide-col-kind"}${showBar ? "" : " hide-col-bar"}" data-id="${j.id}">
      <div class="job-head" data-toggle="${j.id}" title="Klik untuk detail"><span><strong>${j.id}. ${escHtml(j.name)}</strong>${j.ir ? `<span class="ir">${escHtml(j.ir)}</span>` : ""}<span class="kind-tag">${j.kind === "additional" ? "Additional" : "Plan"}</span></span>
      <span class="status ${statusClass(j.status)}">${j.status}%</span></div>
      <div class="job-bar"><div style="width:${j.status}%;background:${statusColor(j.status)}"></div></div>
      <div class="job-detail" hidden>
        <dl>
          <div><dt>No. Urut</dt><dd>${j.id} dari ${jobs.length}</dd></div>
          <div><dt>IR</dt><dd>${escHtml(j.ir || "–")}</dd></div>
          <div><dt>Jenis</dt><dd>${j.kind === "additional" ? "Additional (Non-Plan)" : "Plan Job"}</dd></div>
          <div><dt>Status</dt><dd>${j.status}% — ${j.status >= 100 ? "Selesai" : j.status <= 0 ? "Belum mulai" : "Berjalan"}</dd></div>
        </dl>
        <p style="margin:8px 0 0">Tidak ada tanggal / durasi / remark per job di data sumber — hanya nama, IR, jenis, dan status %.</p>
      </div>
      <div class="controls">
        <input type="range" min="0" max="100" step="5" value="${j.status}" data-role="slider" ${unlocked ? "" : "disabled"} aria-label="Status ${escHtml(j.name)}">
        <input type="number" min="0" max="100" value="${j.status}" data-role="number" ${unlocked ? "" : "disabled"} aria-label="Angka status ${escHtml(j.name)}">
        <span class="quick">${[0, 25, 50, 75, 100].map(v => `<button type="button" data-quick="${v}" ${unlocked ? "" : "disabled"}>${v}%</button>`).join("")}</span>
        <button type="button" class="primary" data-save="${j.id}" ${unlocked ? "" : "disabled"}>Simpan</button>
      </div>
      <p class="save-msg"></p>
    </article>`).join("");

  host.querySelectorAll(".job").forEach((card) => {
    const slider = card.querySelector('[data-role="slider"]');
    const num = card.querySelector('[data-role="number"]');
    const badge = card.querySelector(".status");
    const bar = card.querySelector(".job-bar > div");
    const detail = card.querySelector(".job-detail");
    const sync = (v) => {
      v = Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
      slider.value = v; num.value = v;
      badge.textContent = v + "%"; badge.className = "status " + statusClass(v);
      bar.style.width = v + "%"; bar.style.background = statusColor(v);
    };
    slider.addEventListener("input", () => sync(slider.value));
    num.addEventListener("change", () => sync(num.value));
    card.querySelectorAll("[data-quick]").forEach(b => b.addEventListener("click", () => sync(b.dataset.quick)));
    card.querySelector("[data-save]").addEventListener("click", () => saveJob(card, Number(num.value)));
    card.querySelector(".job-head").addEventListener("click", () => { detail.hidden = !detail.hidden; });
  });
}

// Tambah Job / Shutdown Baru / Today Job / Problem hanya saat
// terbuka (PIN). Saat terkunci, form disembunyikan dan tombol
// dinonaktifkan.
function refreshAddUI() {
  const form = document.getElementById("addJobForm");
  if (form) form.hidden = !unlocked;
  const btn = document.getElementById("newShutdownBtn");
  if (btn) btn.disabled = !unlocked;
  const tj = document.getElementById("todayJobForm");
  if (tj) tj.hidden = !unlocked;
  const pf = document.getElementById("problemForm");
  if (pf) pf.hidden = !unlocked;
  const ew = document.getElementById("editInfoWrap");
  if (ew) ew.hidden = !unlocked;
  const badge = document.getElementById("lockBadge");
  if (badge) {
    badge.textContent = unlocked ? "Terbuka — bisa update" : "Terkunci";
    badge.className = "badge " + (unlocked ? "open" : "view");
  }
  const ls = document.getElementById("lockState");
  if (ls) ls.textContent = unlocked
    ? "Terbuka — bisa update. PIN dicek di server Apps Script, bukan di file publik."
    : "Terkunci — lihat saja. Klik “Buka Kunci Update” dan masukkan PIN untuk mengubah data. PIN dicek di server Apps Script, bukan di file publik.";
}

/* ---------- Tambah Job & Shutdown Baru (via Apps Script) ---------- */
async function postToScript(body) {
  const res = await fetch(CFG.APPS_SCRIPT_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(body)
  });
  return res.json();
}

async function addJob(ev) {
  ev.preventDefault();
  if (!unlocked) return;
  const msg = document.getElementById("addJobMsg");
  const nameInput = document.getElementById("addJobName");
  const name = nameInput.value.trim();
  if (!name) { msg.textContent = "Nama job wajib diisi."; nameInput.focus(); return; }
  if (!CFG.APPS_SCRIPT_URL) {
    msg.textContent = "Live sync belum aktif — tambah job butuh Apps Script. Isi APPS_SCRIPT_URL di config.js setelah deploy.";
    return;
  }
  const cur = current();
  msg.textContent = "Menambah job ke Google Sheet…";
  try {
    const out = await postToScript({
      action: "addJob", pin: sessionPin, shutdownKey: cur.key,
      ir: document.getElementById("addJobIr").value.trim(),
      name: name,
      kind: document.getElementById("addJobKind").value,
      status: Math.max(0, Math.min(100, Math.round(Number(document.getElementById("addJobStatus").value) || 0)))
    });
    if (out && out.ok) {
      await fetchLiveAll();
      render();
      nameInput.value = "";
      document.getElementById("addJobIr").value = "";
      document.getElementById("addJobStatus").value = "0";
      const total = avg(current().jobs || []);
      document.getElementById("addJobMsg").textContent =
        "Job \"" + name + "\" ditambah ke " + cur.key + ". Total progress sekarang " + total + "%.";
    } else {
      msg.textContent = "Gagal menambah job: " + ((out && out.error) || "PIN salah / server menolak.");
    }
  } catch (e) {
    msg.textContent = "Gagal menghubungi Apps Script. Job belum tersimpan.";
  }
}

function fmtLocal(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
}
// Start + Duration -> Est. Finish (dipakai kalau Duration diubah).
function autoEstFinish() {
  const start = document.getElementById("nsStart").value;
  const dur = Number(document.getElementById("nsDuration").value);
  const est = document.getElementById("nsEstFinish");
  if (!start || !dur) return;
  const d = new Date(start);
  if (isNaN(d)) return;
  d.setHours(d.getHours() + dur);
  est.value = fmtLocal(d);
}
// Start + Est. Finish -> Duration (otomatis; dipanggil kalau
// Start atau Est. Finish diubah di form shutdown baru).
function autoDuration() {
  const start = document.getElementById("nsStart").value;
  const est = document.getElementById("nsEstFinish").value;
  const dur = document.getElementById("nsDuration");
  if (!start || !est) return;
  const ms = new Date(est) - new Date(start);
  if (isNaN(ms)) return;
  dur.value = Math.round(ms / 3600000);
}

async function addShutdown(ev) {
  ev.preventDefault();
  if (!unlocked) return;
  const msg = document.getElementById("newShutdownMsg");
  const unitNumber = document.getElementById("nsUnitNumber").value.trim();
  if (!unitNumber) { msg.textContent = "Unit Number wajib diisi."; return; }
  if (!CFG.APPS_SCRIPT_URL) {
    msg.textContent = "Live sync belum aktif — buat shutdown butuh Apps Script. Isi APPS_SCRIPT_URL di config.js setelah deploy.";
    return;
  }
  msg.textContent = "Membuat shutdown " + unitNumber + " di Google Sheet…";
  try {
    const out = await postToScript({
      action: "addShutdown", pin: sessionPin,
      unit_number: unitNumber,
      title: document.getElementById("nsTitle").value.trim(),
      model: document.getElementById("nsModel").value.trim(),
      sn_unit: document.getElementById("nsSn").value.trim(),
      hm: Number(document.getElementById("nsHm").value) || 0,
      hm_unit: Number(document.getElementById("nsHmUnit").value) || 0,
      date_report: document.getElementById("nsDateReport").value,
      start_datetime: document.getElementById("nsStart").value,
      duration_hours: Number(document.getElementById("nsDuration").value) || 0,
      est_finish_datetime: document.getElementById("nsEstFinish").value,
      est_finish_mode: "manual"
    });
    if (out && out.ok) {
      await fetchLiveAll();
      currentKey = out.key;
      render();
      document.getElementById("newShutdownDialog").close();
      document.getElementById("newShutdownForm").reset();
      setSyncNote("Shutdown " + out.key + " dibuat. Tambah job-nya di tab Scope of Job.", true);
    } else {
      msg.textContent = "Gagal membuat shutdown: " + ((out && out.error) || "PIN salah / server menolak.");
    }
  } catch (e) {
    msg.textContent = "Gagal menghubungi Apps Script. Shutdown belum dibuat.";
  }
}

/* ---------- Tambah / Hapus Today Job & Edit Problem (via Apps Script) ---------- */
async function addTodayJob(ev) {
  ev.preventDefault();
  if (!unlocked) return;
  const msg = document.getElementById("todayJobMsg");
  const nameInput = document.getElementById("todayJobName");
  const name = nameInput.value.trim();
  if (!name) { msg.textContent = "Nama Today Job wajib diisi."; nameInput.focus(); return; }
  if (!CFG.APPS_SCRIPT_URL) {
    msg.textContent = "Live sync belum aktif — tambah Today Job butuh Apps Script.";
    return;
  }
  const cur = current();
  msg.textContent = "Menambah Today Job ke Google Sheet…";
  try {
    const out = await postToScript({
      action: "addTodayJob", pin: sessionPin, shutdownKey: cur.key,
      name: name,
      duration_hours: document.getElementById("todayJobDuration").value === ""
        ? 0 : Math.max(0, Number(document.getElementById("todayJobDuration").value) || 0)
    });
    if (out && out.ok) {
      await fetchLiveAll();
      render();
      nameInput.value = "";
      document.getElementById("todayJobDuration").value = "";
      msg.textContent = "Today Job \"" + name + "\" ditambah ke " + cur.key + ".";
    } else {
      msg.textContent = "Gagal menambah Today Job: " + ((out && out.error) || "PIN salah / server menolak.");
    }
  } catch (e) {
    msg.textContent = "Gagal menghubungi Apps Script. Today Job belum tersimpan.";
  }
}

async function deleteTodayJob(name) {
  if (!unlocked) return;
  if (!confirm("Hapus Today Job \"" + name + "\"?")) return;
  const msg = document.getElementById("todayJobMsg");
  if (!CFG.APPS_SCRIPT_URL) { msg.textContent = "Live sync belum aktif — hapus Today Job butuh Apps Script."; return; }
  const cur = current();
  msg.textContent = "Menghapus Today Job…";
  try {
    const out = await postToScript({ action: "deleteTodayJob", pin: sessionPin, shutdownKey: cur.key, name: name });
    if (out && out.ok) {
      await fetchLiveAll();
      render();
      msg.textContent = "Today Job \"" + name + "\" dihapus.";
    } else {
      msg.textContent = "Gagal menghapus Today Job: " + ((out && out.error) || "PIN salah / server menolak.");
    }
  } catch (e) {
    msg.textContent = "Gagal menghubungi Apps Script. Today Job belum dihapus.";
  }
}

async function updateProblem(ev) {
  ev.preventDefault();
  if (!unlocked) return;
  const msg = document.getElementById("problemMsg");
  if (!CFG.APPS_SCRIPT_URL) {
    msg.textContent = "Live sync belum aktif — edit Problem/Pending butuh Apps Script.";
    return;
  }
  const cur = current();
  const durVal = document.getElementById("ppDuration").value;
  const delayVal = document.getElementById("ppTotalDelay").value;
  msg.textContent = "Menyimpan Problem/Pending ke Google Sheet…";
  try {
    const out = await postToScript({
      action: "updateProblem", pin: sessionPin, shutdownKey: cur.key,
      text: document.getElementById("ppText").value.trim(),
      duration_hours: durVal === "" ? null : Math.max(0, Number(durVal) || 0),
      total_delay: delayVal === "" ? 0 : Math.max(0, Number(delayVal) || 0)
    });
    if (out && out.ok) {
      await fetchLiveAll();
      render();
      msg.textContent = "Problem/Pending & Total Delay tersimpan ke " + cur.key + ".";
    } else {
      msg.textContent = "Gagal menyimpan: " + ((out && out.error) || "PIN salah / server menolak.");
    }
  } catch (e) {
    msg.textContent = "Gagal menghubungi Apps Script. Perubahan belum tersimpan.";
  }
}

/* ---------- Edit Info & Jadwal (via Apps Script) ---------- */
// Potong nilai tanggal ke format input: "yyyy-MM-dd" untuk date,
// "yyyy-MM-ddTHH:mm" untuk datetime-local (nilai server bisa
// membawa detik, misal "2026-11-29T06:00:00").
function toLocalInput(v, withTime) {
  if (!v) return "";
  const s = String(v);
  return withTime ? s.slice(0, 16) : s.slice(0, 10);
}
function fillEditInfoForm() {
  const cur = current();
  if (!cur) return;
  const u = cur.unit, s = cur.schedule;
  document.getElementById("editTitle").value = cur.title || "";
  document.getElementById("editModel").value = u.model || "";
  document.getElementById("editUnitNumber").value = u.unit_number || "";
  document.getElementById("editSn").value = u.sn_unit || "";
  // HM bisa datang sebagai string koma desimal ("56929,7") dari
  // snapshot lama — ubah ke titik supaya input number menerimanya.
  document.getElementById("editHm").value = String(u.hm ?? "").replace(",", ".");
  document.getElementById("editHmUnit").value = u.hm_unit ?? "";
  document.getElementById("editDateReport").value = toLocalInput(s.date_report, false);
  document.getElementById("editStart").value = toLocalInput(s.start_datetime, true);
  document.getElementById("editEstFinish").value = toLocalInput(s.est_finish_datetime, true);
  document.getElementById("editActualFinish").value = toLocalInput(s.actual_finish_datetime, true);
}

async function updateShutdown(ev) {
  ev.preventDefault();
  if (!unlocked) return;
  const msg = document.getElementById("editInfoMsg");
  if (!CFG.APPS_SCRIPT_URL) {
    msg.textContent = "Live sync belum aktif — edit Info & Jadwal butuh Apps Script.";
    return;
  }
  const cur = current();
  msg.textContent = "Menyimpan Info & Jadwal ke Google Sheet…";
  try {
    const out = await postToScript({
      action: "updateShutdown", pin: sessionPin, shutdownKey: cur.key,
      title: document.getElementById("editTitle").value.trim(),
      model: document.getElementById("editModel").value.trim(),
      sn_unit: document.getElementById("editSn").value.trim(),
      hm: document.getElementById("editHm").value,
      hm_unit: document.getElementById("editHmUnit").value,
      date_report: document.getElementById("editDateReport").value,
      start_datetime: document.getElementById("editStart").value,
      est_finish_datetime: document.getElementById("editEstFinish").value,
      actual_finish_datetime: document.getElementById("editActualFinish").value
    });
    if (out && out.ok) {
      await fetchLiveAll();
      render();
      document.getElementById("editInfoForm").hidden = true;
      msg.textContent = "Info & Jadwal tersimpan ke " + cur.key + ". Duration dihitung ulang otomatis dari tanggal.";
    } else {
      msg.textContent = "Gagal menyimpan: " + ((out && out.error) || "PIN salah / server menolak.");
    }
  } catch (e) {
    msg.textContent = "Gagal menghubungi Apps Script. Perubahan belum tersimpan.";
  }
}

/* ---------- Hapus Shutdown (via Apps Script) ---------- */
async function deleteShutdown() {
  if (!unlocked) return;
  const cur = current();
  if (!cur) return;
  const label = cur.unit.unit_number + " (" + (cur.title || "") + ")";
  if (!confirm("Hapus shutdown " + label + "? Semua job dan today job-nya ikut terhapus permanen dari Sheet. Lanjutkan?")) return;
  const msg = document.getElementById("deleteShutdownMsg");
  if (!CFG.APPS_SCRIPT_URL) {
    msg.textContent = "Live sync belum aktif — hapus shutdown butuh Apps Script.";
    return;
  }
  const deletedKey = cur.key;
  msg.textContent = "Menghapus shutdown " + cur.unit.unit_number + " dari Google Sheet…";
  try {
    const out = await postToScript({ action: "deleteShutdown", pin: sessionPin, shutdownKey: deletedKey });
    if (out && out.ok) {
      await fetchLiveAll();
      // Kalau live mengembalikan daftar kosong, fetchLiveAll sudah
      // mengosongkan daftar; kalau tidak, buang shutdown yang
      // dihapus dari daftar lokal supaya tidak tampil lagi.
      if (shutdowns.some(s => s.key === deletedKey)) {
        shutdowns = shutdowns.filter(s => s.key !== deletedKey);
        currentKey = shutdowns.length ? shutdowns[0].key : "";
        buildSelector();
      }
      render();
      msg.textContent = "Shutdown " + deletedKey + " dihapus dari Google Sheet.";
    } else {
      msg.textContent = "Gagal menghapus shutdown: " + ((out && out.error) || "PIN salah / server menolak.");
    }
  } catch (e) {
    msg.textContent = "Gagal menghubungi Apps Script. Shutdown belum dihapus.";
  }
}

/* ---------- Judul report (default hanya kalau input kosong) ---------- */
function defaultShotTitle() {
  const cur = current();
  if (!cur) return "";
  return (cur.key + " " + (cur.title || "")).trim().toUpperCase();
}
function setShotTitleDefault() {
  const input = document.getElementById("shotTitle");
  if (input && !input.value.trim()) input.value = defaultShotTitle();
}

/* ---------- Simpan satu job ---------- */
function setSaveMsg(id, text) {
  const el = document.querySelector(`.job[data-id="${id}"] .save-msg`);
  if (el) el.textContent = text;
}

async function saveJob(card, value) {
  if (!unlocked) return;
  const id = Number(card.dataset.id);
  const cur = current();
  const job = cur.jobs.find(j => j.id === id);
  if (!job) return;
  job.status = value;
  render();
  if (!CFG.APPS_SCRIPT_URL) {
    setSaveMsg(id, "Tersimpan lokal saja (live sync belum aktif). Isi APPS_SCRIPT_URL di config.js.");
    return;
  }
  setSaveMsg(id, "Mengirim ke Google Sheet…");
  try {
    const res = await fetch(CFG.APPS_SCRIPT_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "updateJob", pin: sessionPin, shutdownKey: cur.key, id, name: job.name, ir: job.ir, status: value })
    });
    const out = await res.json();
    if (out && out.ok) {
      if (Array.isArray(out.jobs)) { cur.jobs = out.jobs; render(); }
      setSaveMsg(id, "Tersimpan ke Google Sheet.");
    } else {
      setSaveMsg(id, "Gagal menyimpan: " + ((out && out.error) || "PIN salah / server menolak."));
    }
  } catch (e) {
    setSaveMsg(id, "Gagal menghubungi Apps Script. Perubahan hanya lokal.");
  }
}

/* ---------- Wiring ---------- */
document.getElementById("shutdownSelect").addEventListener("change", async (ev) => {
  currentKey = ev.target.value;
  await fetchLive();
  render();
});
document.querySelectorAll(".tab").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));
document.querySelectorAll("[data-goto-tab]").forEach(b => b.addEventListener("click", () => showTab(b.dataset.gotoTab)));
document.getElementById("scopeSearch").addEventListener("input", renderJobs);
document.getElementById("scopeFilter").addEventListener("change", renderJobs);
document.getElementById("scopeSort").addEventListener("change", renderJobs);
["colIr", "colKind", "colBar"].forEach(id => document.getElementById(id).addEventListener("change", renderJobs));
document.getElementById("reportMode").addEventListener("change", () => { renderReportPreview(current(), reportOpts()); updateReportNote(); });
document.getElementById("reportDateInput").addEventListener("change", () => renderReportPreview(current(), reportOpts()));
document.getElementById("shotTitle").addEventListener("input", (ev) => { shotTitleDirty = ev.target.value.trim() !== ""; renderReportPreview(current(), reportOpts()); });
document.getElementById("shotBtn").addEventListener("click", () => saveReportPng(current(), reportOpts()));
document.getElementById("excelBtn").addEventListener("click", () => downloadExcel(current()));
document.getElementById("printBtn").addEventListener("click", () => window.print());
document.getElementById("refreshBtn").addEventListener("click", async () => { await fetchLiveAll(); render(); });
document.getElementById("addJobForm").addEventListener("submit", (ev) => addJob(ev));
document.getElementById("todayJobForm").addEventListener("submit", (ev) => addTodayJob(ev));
document.getElementById("problemForm").addEventListener("submit", (ev) => updateProblem(ev));
document.getElementById("editInfoBtn").addEventListener("click", () => {
  if (!unlocked) return;
  fillEditInfoForm();
  document.getElementById("editInfoMsg").textContent = "";
  document.getElementById("editInfoForm").hidden = false;
});
document.getElementById("editInfoForm").addEventListener("submit", (ev) => updateShutdown(ev));
document.getElementById("editInfoCancel").addEventListener("click", () => {
  document.getElementById("editInfoForm").hidden = true;
  document.getElementById("editInfoMsg").textContent = "";
});
document.getElementById("deleteShutdownBtn").addEventListener("click", () => deleteShutdown());
document.getElementById("newShutdownBtn").addEventListener("click", () => {
  if (!unlocked) return;
  document.getElementById("newShutdownMsg").textContent = "";
  const today = new Date().toISOString().slice(0, 10);
  if (!document.getElementById("nsDateReport").value) document.getElementById("nsDateReport").value = today;
  document.getElementById("newShutdownDialog").showModal();
});
document.getElementById("nsStart").addEventListener("change", () => {
  // Kalau Est. Finish sudah terisi, Start baru -> Duration ikut berubah;
  // kalau belum, Duration yang ada -> Est. Finish dihitung.
  if (document.getElementById("nsEstFinish").value) autoDuration();
  else autoEstFinish();
});
document.getElementById("nsDuration").addEventListener("change", autoEstFinish);
document.getElementById("nsEstFinish").addEventListener("change", autoDuration);
document.getElementById("newShutdownForm").addEventListener("submit", (ev) => addShutdown(ev));
document.getElementById("unlockBtn").addEventListener("click", () => {
  document.getElementById("pinError").hidden = true;
  document.getElementById("pinInput").value = "";
  document.getElementById("pinDialog").showModal();
});
document.getElementById("pinSubmit").addEventListener("click", (ev) => {
  ev.preventDefault();
  const pin = document.getElementById("pinInput").value.trim();
  if (!pin) return;
  // PIN is verified server-side by Apps Script when saving.
  // If no Apps Script URL is set yet, unlock locally for demo only
  // and show the sync note; the server still checks it on save.
  sessionPin = pin; unlocked = true;
  document.getElementById("pinDialog").close();
  document.getElementById("lockState").textContent = "Terbuka — bisa update";
  document.getElementById("unlockBtn").hidden = true;
  document.getElementById("lockBtn").hidden = false;
  render();
});
document.getElementById("lockBtn").addEventListener("click", () => {
  unlocked = false; sessionPin = "";
  document.getElementById("lockState").textContent = "Terkunci — lihat saja";
  document.getElementById("unlockBtn").hidden = false;
  document.getElementById("lockBtn").hidden = true;
  render();
});
/* Sidebar / tema (mekanisme sama dengan hub) */
document.getElementById("collapseBtn").addEventListener("click", () => document.getElementById("app").classList.toggle("collapsed"));
document.getElementById("menuBtn").addEventListener("click", () => document.getElementById("app").classList.toggle("nav-open"));
document.getElementById("scrim").addEventListener("click", () => document.getElementById("app").classList.remove("nav-open"));
document.getElementById("themeBtn").addEventListener("click", toggleTheme);
document.getElementById("themeSettingsBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const pop = document.getElementById("themePop");
  pop.hidden = !pop.hidden;
});
document.querySelectorAll(".theme-opt").forEach(b => b.addEventListener("click", () => {
  applyTheme(b.dataset.themeOpt);
  document.getElementById("themePop").hidden = true;
}));
applyTheme(getTheme());
showTab(tabFromHash());

loadData();
