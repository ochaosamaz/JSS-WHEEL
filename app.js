/* Shutdown DT2445 public site.
 * Reads data.json first. If APPS_SCRIPT_URL is set, it can also fetch
 * live data and post updates. PIN is held only in memory for this
 * browser session (never written to a file, localStorage, or the repo).
 */
let DATA = null;
let unlocked = false;
let sessionPin = "";
const CFG = window.SHUTDOWN_CONFIG || { APPS_SCRIPT_URL: "" };

function fmtDate(s) {
  if (!s) return "–";
  const d = new Date(s);
  return isNaN(d) ? s : d.toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
function statusClass(v) { return v >= 100 ? "done" : v <= 0 ? "none" : "part"; }
function statusColor(v) { return v >= 100 ? "#16a34a" : v <= 0 ? "#dc2626" : "#ea580c"; }
function avg(jobs) {
  if (!jobs.length) return 0;
  return Math.round(jobs.reduce((a, j) => a + Number(j.status || 0), 0) / jobs.length);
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
  // Try live data if Apps Script is configured; fall back to snapshot.
  if (CFG.APPS_SCRIPT_URL) {
    try {
      const r = await fetch(CFG.APPS_SCRIPT_URL + "?action=get", { cache: "no-store" });
      const live = await r.json();
      if (live && live.ok && Array.isArray(live.jobs)) { DATA.jobs = live.jobs; if (live.unit) DATA.unit = live.unit; if (live.schedule) DATA.schedule = live.schedule; }
      note.textContent = "Live sync aktif: data dibaca dari Google Sheet.";
    } catch (e) {
      note.textContent = "Live sync belum aktif / Apps Script tidak merespons — menampilkan snapshot data.json. Isi APPS_SCRIPT_URL di config.js setelah deploy Apps Script.";
    }
  } else {
    note.textContent = "Live sync belum aktif — menampilkan snapshot data.json. Update tersimpan lokal saja sampai APPS_SCRIPT_URL di config.js diisi setelah deploy Apps Script.";
  }
  render();
}

function render() {
  const u = DATA.unit, s = DATA.schedule, jobs = DATA.jobs;
  document.getElementById("unitGrid").innerHTML = [
    ["Model", u.model], ["Unit Number", u.unit_number], ["SN Unit", u.sn_unit],
    ["HM", u.hm], ["HM Unit", u.hm_unit], ["Date Report", "01 Des 2026"],
    ["Start Date", fmtDate(s.start_datetime)], ["Duration", s.duration_hours + " jam"],
    ["Est. Finish (manual)", fmtDate(s.est_finish_datetime)], ["Total Delay", (s.total_delay || 0) + " jam"]
  ].map(([k, v]) => `<div class="kv"><b>${k}</b><span>${v}</span></div>`).join("");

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
}

async function saveJob(card, value) {
  const id = Number(card.dataset.id);
  const msg = card.querySelector(".save-msg");
  const job = DATA.jobs.find(j => j.id === id);
  if (!job) return;
  job.status = value;
  render();
  if (!CFG.APPS_SCRIPT_URL) {
    msg.textContent = "Tersimpan lokal saja (live sync belum aktif). Isi APPS_SCRIPT_URL di config.js.";
    return;
  }
  msg.textContent = "Mengirim ke Google Sheet…";
  try {
    const res = await fetch(CFG.APPS_SCRIPT_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "updateJob", pin: sessionPin, id, name: job.name, ir: job.ir, status: value })
    });
    const out = await res.json();
    if (out && out.ok) { msg.textContent = "Tersimpan ke Google Sheet."; if (Array.isArray(out.jobs)) { DATA.jobs = out.jobs; render(); } }
    else { msg.textContent = "Gagal menyimpan: " + ((out && out.error) || "PIN salah / server menolak."); }
  } catch (e) {
    msg.textContent = "Gagal menghubungi Apps Script. Perubahan hanya lokal.";
  }
}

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
