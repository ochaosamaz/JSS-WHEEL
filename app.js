/* Shutdown public site — DT2445 & GR3050.
 * Reads data.json (shutdowns array; legacy single-shutdown shape is
 * also accepted). If APPS_SCRIPT_URL is set, it can fetch live data
 * for the selected shutdown (?action=get&shutdownKey=...) and post
 * updates with the shutdown key so the server can tell DT2445 jobs
 * from GR3050 jobs. PIN is held only in memory for this browser
 * session (never written to a file, localStorage, or the repo).
 */
let DATA = null;
let shutdowns = [];
let currentKey = "DT2445";
let unlocked = false;
let sessionPin = "";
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
  if (Array.isArray(data.shutdowns) && data.shutdowns.length) return data.shutdowns;
  if (data.unit && Array.isArray(data.jobs)) {
    return [{
      key: (data.unit && data.unit.unit_code) || "DT2445",
      title: data.title || "Shutdown",
      unit: data.unit, schedule: data.schedule, jobs: data.jobs,
      problemPending: data.problemPending || { text: "", duration_hours: null },
      todayJobs: data.todayJobs || data.today_jobs || []
    }];
  }
  return [];
}

async function loadData() {
  const note = document.getElementById("syncNote");
  try {
    const res = await fetch("data.json", { cache: "no-store" });
    DATA = await res.json();
  } catch (e) {
    note.textContent = "Gagal memuat data.json. Periksa apakah file data.json ada di folder yang sama.";
    return;
  }
  shutdowns = normalise(DATA);
  if (!shutdowns.length) {
    note.textContent = "data.json tidak berisi shutdown apa pun.";
    return;
  }
  currentKey = DATA.default_shutdown_key || shutdowns[0].key;
  if (!shutdowns.some(s => s.key === currentKey)) currentKey = shutdowns[0].key;
  buildSelector();
  await fetchLive();
  render();
}

function buildSelector() {
  const sel = document.getElementById("shutdownSelect");
  sel.innerHTML = shutdowns.map(s =>
    `<option value="${s.key}">${s.key} — ${s.unit.model} (${s.jobs.length} job)</option>`).join("");
  sel.value = currentKey;
}

async function fetchLive() {
  const note = document.getElementById("syncNote");
  if (!CFG.APPS_SCRIPT_URL) {
    note.textContent = "Live sync belum aktif — menampilkan snapshot data.json. Update tersimpan lokal saja sampai APPS_SCRIPT_URL di config.js diisi setelah deploy Apps Script.";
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
      note.textContent = "Live sync aktif: data dibaca dari Google Sheet.";
    } else {
      note.textContent = "Apps Script merespons tapi data live tidak tersedia — menampilkan snapshot data.json.";
    }
  } catch (e) {
    note.textContent = "Live sync belum aktif / Apps Script tidak merespons — menampilkan snapshot data.json. Isi APPS_SCRIPT_URL di config.js setelah deploy Apps Script.";
  }
}

function render() {
  const cur = current();
  if (!cur) return;
  const u = cur.unit, s = cur.schedule, jobs = cur.jobs || [];
  const pp = cur.problemPending || { text: "", duration_hours: null };
  const today = cur.todayJobs || [];

  document.title = (cur.title || ("Shutdown " + cur.key)) + " | DH";
  document.getElementById("reportTitle").textContent = cur.title || ("Shutdown " + cur.key);
  document.getElementById("reportSubtitle").textContent =
    "Unit " + u.model + " · " + u.unit_number + " · SN " + u.sn_unit;
  document.getElementById("shutdownSelect").value = cur.key;
  document.getElementById("scopeTitle").textContent = "2 Scope of Job " + u.unit_code;
  document.getElementById("pageFooter").textContent =
    "Shutdown " + cur.key + " · Date Report " + fmtDateOnly(s.date_report) +
    " · Sumber data utama: Google Sheet “Shutdown DT2445”";

  document.getElementById("unitRow").innerHTML =
    `<td>${u.model}</td><td>${u.unit_number}</td><td>${u.sn_unit}</td><td>${u.hm}</td>`;
  document.getElementById("unitGrid").innerHTML = [
    ["HM Unit", u.hm_unit],
    ["Unit Code", u.unit_code]
  ].map(([k, v]) => `<div class="kv"><b>${k}</b><span>${v}</span></div>`).join("");

  document.getElementById("scheduleRows").innerHTML = [
    ["Date Report", fmtDateOnly(s.date_report)],
    ["Unit Code", u.unit_code],
    ["HM Unit", u.hm_unit],
    ["Start Date", fmtDate(s.start_datetime)],
    ["Duration", (s.duration_hours ?? "–") + " jam"],
    ["Est. Finish", fmtDate(s.est_finish_datetime)],
    ["Actual Finish", s.actual_finish_datetime ? fmtDate(s.actual_finish_datetime) : "–"]
  ].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("");
  document.getElementById("estNote").textContent =
    s.est_finish_note || (s.est_finish_mode === "manual"
      ? "Est. Finish ditampilkan sebagai nilai manual dari laporan asli."
      : "");

  const total = avg(jobs);
  const done = jobs.filter(j => j.status >= 100).length;
  const part = jobs.filter(j => j.status > 0 && j.status < 100).length;
  const none = jobs.filter(j => j.status <= 0).length;
  document.getElementById("totalPct").textContent = total + "%";
  document.getElementById("totalBar").style.width = total + "%";
  document.getElementById("totalText").textContent = `${done} selesai · ${part} berjalan · ${none} belum mulai · dari ${jobs.length} Plan Job`;
  document.getElementById("donutText").textContent = total + "%";
  const C = 2 * Math.PI * 48;
  const seg = (n) => (n / jobs.length) * C;
  const dDone = document.getElementById("donutDone"), dPart = document.getElementById("donutPart"), dNone = document.getElementById("donutNone");
  dDone.setAttribute("stroke-dasharray", `${seg(done)} ${C - seg(done)}`);
  dPart.setAttribute("stroke-dasharray", `${seg(part)} ${C - seg(part)}`);
  dPart.setAttribute("stroke-dashoffset", String(-seg(done)));
  dNone.setAttribute("stroke-dasharray", `${seg(none)} ${C - seg(none)}`);
  dNone.setAttribute("stroke-dashoffset", String(-seg(done) - seg(part)));
  document.getElementById("legDone").textContent = `Selesai 100% — ${done} job`;
  document.getElementById("legPart").textContent = `Berjalan 1–99% — ${part} job`;
  document.getElementById("legNone").textContent = `Belum mulai 0% — ${none} job`;

  document.getElementById("problemText").textContent = pp.text || "–";
  document.getElementById("problemDuration").textContent =
    (pp.duration_hours === null || pp.duration_hours === undefined || pp.duration_hours === "") ? "–" : pp.duration_hours;
  document.getElementById("totalDelay").textContent = (s.total_delay ?? 0) + "";

  document.getElementById("todayJobRows").innerHTML = today.length
    ? today.map(t => {
        const name = typeof t === "string" ? t : (t.name || t.job || "");
        const dur = typeof t === "object" ? (t.duration_hours ?? t.duration ?? "–") : "–";
        return `<tr><td>${name}</td><td>${dur}</td></tr>`;
      }).join("")
    : `<tr><td>–</td><td>–</td></tr>`;

  document.getElementById("jobList").innerHTML = jobs.map((j) => `
    <article class="job" data-id="${j.id}">
      <div class="job-head"><span><strong>${j.id}. ${j.name}</strong>${j.ir ? `<span class="ir">${j.ir}</span>` : ""}</span>
      <span class="status ${statusClass(j.status)}">${j.status}%</span></div>
      <div class="job-bar"><div style="width:${j.status}%;background:${statusColor(j.status)}"></div></div>
      <div class="controls">
        <input type="range" min="0" max="100" step="5" value="${j.status}" data-role="slider" ${unlocked ? "" : "disabled"} aria-label="Status ${j.name}">
        <input type="number" min="0" max="100" value="${j.status}" data-role="number" ${unlocked ? "" : "disabled"} aria-label="Angka status ${j.name}">
        <span class="quick">${[0, 25, 50, 75, 100].map(v => `<button type="button" data-quick="${v}" ${unlocked ? "" : "disabled"}>${v}%</button>`).join("")}</span>
        <button type="button" class="primary" data-save="${j.id}" ${unlocked ? "" : "disabled"}>Simpan</button>
      </div>
      <p class="save-msg" style="margin:6px 0 0;color:var(--muted);font-size:13px"></p>
    </article>`).join("");

  document.querySelectorAll(".job").forEach((card) => {
    const slider = card.querySelector('[data-role="slider"]');
    const num = card.querySelector('[data-role="number"]');
    const badge = card.querySelector(".status");
    const bar = card.querySelector(".job-bar > div");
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
  });

  renderShotScope();
  setShotTitleDefault();
}

/* ---------- Screenshot report (PNG landscape, auto-save) ---------- */
function escHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function defaultShotTitle() {
  const cur = current();
  if (!cur) return "";
  return (cur.key + " " + (cur.title || "")).trim().toUpperCase();
}
function setShotTitleDefault() {
  const input = document.getElementById("shotTitle");
  if (input && !input.value.trim()) input.value = defaultShotTitle();
}
function renderShotScope() {
  const body = document.getElementById("shotScopeBody");
  if (!body) return;
  const cur = current();
  const jobs = (cur && cur.jobs) || [];
  const half = Math.ceil(jobs.length / 2);
  const halves = [jobs.slice(0, half), jobs.slice(half)];
  body.innerHTML = halves.map(list => `
    <table class="report-table shot-table">
      <thead><tr><th>IR</th><th>Plan Job</th><th>Status</th></tr></thead>
      <tbody>${list.map(j => `
        <tr><td>${escHtml(j.ir || "–")}</td><td>${escHtml(j.name)}</td>
        <td style="color:${statusColor(j.status)};font-weight:800">${j.status}%</td></tr>`).join("")}
      </tbody>
    </table>`).join("");
}
function shotModeOn() {
  return document.body.classList.contains("shot-mode");
}
function setShotMode(on) {
  const cur = current();
  document.body.classList.toggle("shot-mode", on);
  document.getElementById("shotBanner").hidden = !on;
  document.getElementById("shotScope").hidden = !on;
  document.getElementById("shotToggle").textContent = on ? "Mode Screenshot: Nyala" : "Mode Screenshot: Mati";
  if (on && cur) {
    const title = (document.getElementById("shotTitle").value.trim() || defaultShotTitle()).toUpperCase();
    document.getElementById("shotBannerTitle").textContent = title;
    document.getElementById("shotBannerSub").textContent =
      "Unit " + cur.unit.model + " · " + cur.unit_number + " · SN " + cur.unit.sn_unit +
      " · Date Report " + fmtDateOnly(cur.schedule.date_report) + " · Progress " + avg(cur.jobs || []) + "%";
    document.getElementById("shotMsg").textContent =
      "Mode Screenshot nyala — tampilan bersih (tanpa tombol update). Pencet Simpan Screenshot buat download PNG landscape.";
  } else {
    document.getElementById("shotMsg").textContent = "";
  }
  renderShotScope();
}
function loadHtml2Canvas() {
  if (window.html2canvas) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js";
    s.onload = resolve;
    s.onerror = () => reject(new Error("html2canvas gagal dimuat"));
    document.head.appendChild(s);
  });
}
function sanitiseFilename(title) {
  return title.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "SHUTDOWN-REPORT";
}
async function saveScreenshot() {
  const msg = document.getElementById("shotMsg");
  if (!shotModeOn()) setShotMode(true);
  msg.textContent = "Menyiapkan screenshot…";
  await new Promise(r => setTimeout(r, 400));
  try {
    await loadHtml2Canvas();
  } catch (e) {
    msg.textContent = "Gagal memuat html2canvas (cek internet) — dibuka dialog print, pilih Save as PDF, Landscape.";
    window.print();
    return;
  }
  try {
    const canvas = await window.html2canvas(document.getElementById("reportSheet"), {
      scale: 2, backgroundColor: "#ffffff", useCORS: true
    });
    const title = (document.getElementById("shotTitle").value.trim() || defaultShotTitle());
    const date = new Date().toISOString().slice(0, 10);
    const filename = sanitiseFilename(title) + "_" + date + ".png";
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    msg.textContent = "Tersimpan: " + filename + " — cek folder Downloads, tinggal kirim ke boss.";
  } catch (e) {
    msg.textContent = "Screenshot gagal (" + (e && e.message ? e.message : "error") + ") — coba lagi, atau pakai print (Ctrl+P, Landscape).";
  }
}

function setSaveMsg(id, text) {
  const el = document.querySelector(`.job[data-id="${id}"] .save-msg`);
  if (el) el.textContent = text;
}

async function saveJob(card, value) {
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

document.getElementById("shutdownSelect").addEventListener("change", async (ev) => {
  currentKey = ev.target.value;
  await fetchLive();
  render();
  if (shotModeOn()) setShotMode(true);
});
document.getElementById("shotToggle").addEventListener("click", () => setShotMode(!shotModeOn()));
document.getElementById("shotBtn").addEventListener("click", () => saveScreenshot());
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

loadData();
