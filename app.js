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
  await fetchLiveAll();
  render();
}

// Ambil SEMUA shutdown dari Sheet (doGet tanpa shutdownKey), supaya
// shutdown yang dibuat dari situs publik langsung tampil meski
// data.json belum punya datanya. Problem/Pending (kolom O/P) dan
// Total Delay (kolom Q) dibaca dari tab Shutdowns; kalau live
// kosong, nilai dipertahankan dari snapshot data.json.
async function fetchLiveAll() {
  const note = document.getElementById("syncNote");
  if (!CFG.APPS_SCRIPT_URL) {
    note.textContent = "Live sync belum aktif — menampilkan snapshot data.json. Update tersimpan lokal saja sampai APPS_SCRIPT_URL di config.js diisi setelah deploy Apps Script.";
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
      note.textContent = shutdowns.length
        ? "Live sync aktif: data dibaca dari Google Sheet."
        : "Live sync aktif: tidak ada shutdown di Sheet — buat baru lewat + Shutdown Baru.";
      return true;
    }
    note.textContent = "Apps Script merespons tapi data live tidak tersedia — menampilkan snapshot data.json.";
    return false;
  } catch (e) {
    note.textContent = "Live sync belum aktif / Apps Script tidak merespons — menampilkan snapshot data.json. Isi APPS_SCRIPT_URL di config.js setelah deploy Apps Script.";
    return false;
  }
}

function buildSelector() {
  const sel = document.getElementById("shutdownSelect");
  // Label memakai Unit Number (DT2445), bukan Key Sheet-nya
  // ("DT2445-1") — value tetap key agar cocok dengan kolom Sheet.
  sel.innerHTML = shutdowns.map(s =>
    `<option value="${s.key}">${s.unit.unit_number} — ${s.unit.model} (${s.jobs.length} job)</option>`).join("");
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
  if (!cur) {
    // Empty state: tidak ada shutdown sama sekali (misal yang
    // terakhir baru dihapus). Kosongkan tampilan, jangan biarkan
    // report shutdown lama tertinggal di layar.
    document.title = "Belum ada shutdown | DH";
    document.getElementById("reportTitle").textContent = "Belum ada shutdown";
    document.getElementById("reportSubtitle").textContent = "Buat shutdown baru lewat + Shutdown Baru di atas (butuh PIN).";
    document.getElementById("shutdownSelect").value = "";
    document.getElementById("scopeTitle").textContent = "2 Scope of Job";
    document.getElementById("pageFooter").textContent = "Belum ada shutdown · Sumber data utama: Google Sheet “Shutdown DT2445”";
    document.getElementById("unitRow").innerHTML = "<td>–</td><td>–</td><td>–</td><td>–</td>";
    document.getElementById("unitGrid").innerHTML = "";
    document.getElementById("scheduleRows").innerHTML = "";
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
    document.getElementById("jobList").innerHTML =
      "<p style=\"color:var(--muted)\">Belum ada shutdown. Buat shutdown baru lewat tombol + Shutdown Baru di atas (butuh PIN).</p>";
    renderShotScope();
    setShotTitleDefault();
    refreshAddUI();
    return;
  }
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
    ["Duration", (autoDurationHours(s) ?? "–") + " jam"],
    ["Est. Finish", fmtDate(s.est_finish_datetime)],
    ["Actual Finish", s.actual_finish_datetime ? fmtDate(s.actual_finish_datetime) : "–"]
  ].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("");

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
        const del = unlocked
          ? ` <button type="button" class="today-del" data-today-name="${escHtml(name)}" title="Hapus Today Job ini">✕</button>`
          : "";
        return `<tr><td>${escHtml(name)}${del}</td><td>${dur}</td></tr>`;
      }).join("")
    : `<tr><td>–</td><td>–</td></tr>`;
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
  refreshAddUI();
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
      document.getElementById("syncNote").textContent =
        "Shutdown " + out.key + " dibuat. Tambah job-nya di bawah daftar job.";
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
  document.getElementById("shotExit").hidden = !on;
  document.getElementById("shotToggle").textContent = on ? "Mode Screenshot: Nyala" : "Mode Screenshot: Mati";
  if (on && cur) {
    const title = (document.getElementById("shotTitle").value.trim() || defaultShotTitle()).toUpperCase();
    document.getElementById("shotBannerTitle").textContent = title;
    document.getElementById("shotBannerSub").textContent =
      "Unit " + cur.unit.model + " · " + cur.unit.unit_number + " · SN " + cur.unit.sn_unit +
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

/* ---------- Download Excel (.xlsx) — client-side, tanpa PIN ---------- */
function loadSheetJS() {
  if (window.XLSX) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
    s.onload = resolve;
    s.onerror = () => reject(new Error("SheetJS gagal dimuat"));
    document.head.appendChild(s);
  });
}
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// Fallback kalau CDN SheetJS gagal: unduh daftar job sebagai CSV.
function downloadJobsCsv(cur, date) {
  const jobs = cur.jobs || [];
  const esc = (v) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [["IR", "Job Name", "Kind", "Status (%)"]];
  jobs.forEach(j => lines.push([j.ir || "", j.name || "", j.kind === "additional" ? "Additional" : "Plan", Number(j.status || 0)]));
  lines.push(["", "TOTAL (rata-rata)", "", avg(jobs)]);
  const csv = lines.map(r => r.map(esc).join(",")).join("\n");
  const filename = sanitiseFilename(cur.unit.unit_number + "-JOBS") + "_" + date + ".csv";
  downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), filename);
  return filename;
}
async function downloadExcel() {
  const msg = document.getElementById("shotMsg");
  const cur = current();
  if (!cur) { msg.textContent = "Belum ada shutdown untuk diunduh."; return; }
  const u = cur.unit, s = cur.schedule, jobs = cur.jobs || [];
  const pp = cur.problemPending || { text: "", duration_hours: null };
  const today = cur.todayJobs || [];
  const total = avg(jobs);
  const done = jobs.filter(j => j.status >= 100).length;
  const part = jobs.filter(j => j.status > 0 && j.status < 100).length;
  const none = jobs.filter(j => j.status <= 0).length;
  const date = new Date().toISOString().slice(0, 10);
  const filename = sanitiseFilename(u.unit_number + "-REPORT") + "_" + date + ".xlsx";
  msg.textContent = "Menyiapkan file Excel…";
  try {
    await loadSheetJS();
  } catch (e) {
    const csvFile = downloadJobsCsv(cur, date);
    msg.textContent = "Library Excel gagal dimuat (cek internet) — sebagai gantinya diunduh CSV: " + csvFile + " — cek folder Downloads.";
    return;
  }
  try {
    // Sheet "Report": mengikuti layout report di layar.
    const reportRows = [
      [(cur.key + " " + (cur.title || "")).trim().toUpperCase()],
      ["Unit " + u.model + " · " + u.unit_number + " · SN " + u.sn_unit + " · Date Report " + fmtDateOnly(s.date_report) + " · Progress " + total + "%"],
      [],
      ["1 Unit"],
      ["Model", "Unit Number", "SN Unit", "HM"],
      [u.model, u.unit_number, u.sn_unit, u.hm],
      ["HM Unit", u.hm_unit],
      ["Unit Code", u.unit_code],
      [],
      ["Date Report", fmtDateOnly(s.date_report)],
      ["Unit Code", u.unit_code],
      ["HM Unit", u.hm_unit],
      ["Start Date", fmtDate(s.start_datetime)],
      ["Duration", (autoDurationHours(s) ?? "–") + " jam"],
      ["Est. Finish", fmtDate(s.est_finish_datetime)],
      ["Actual Finish", s.actual_finish_datetime ? fmtDate(s.actual_finish_datetime) : "–"],
      [],
      ["Progress Job", total + "%"],
      ["Selesai 100%", done + " job"],
      ["Berjalan 1–99%", part + " job"],
      ["Belum mulai 0%", none + " job"],
      ["Total Job", jobs.length + " job"],
      [],
      ["Problem/Pending", "Duration (Hours)"],
      [pp.text || "–", (pp.duration_hours === null || pp.duration_hours === undefined || pp.duration_hours === "") ? "–" : pp.duration_hours],
      ["Total Delay", (s.total_delay ?? 0)],
      [],
      ["Today Job", "Duration (Hours)"],
      ...(today.length
        ? today.map(t => {
            const name = typeof t === "string" ? t : (t.name || t.job || "");
            const dur = typeof t === "object" ? (t.duration_hours ?? t.duration ?? "–") : "–";
            return [name, dur];
          })
        : [["–", "–"]]),
      [],
      ["Scope of Job"],
      ["No", "IR", "Plan Job", "Kind", "Status (%)"],
      ...jobs.map(j => [j.id, j.ir || "", j.name, j.kind === "additional" ? "Additional" : "Plan", Number(j.status || 0)]),
      ["", "", "TOTAL (rata-rata)", "", total]
    ];
    const wsReport = XLSX.utils.aoa_to_sheet(reportRows);
    wsReport["!cols"] = [{ wch: 38 }, { wch: 46 }, { wch: 14 }, { wch: 12 }, { wch: 12 }];
    // Sheet "Jobs": satu baris per job + total di bawah.
    const jobRows = [
      ["IR", "Job Name", "Kind", "Status (%)"],
      ...jobs.map(j => [j.ir || "", j.name, j.kind === "additional" ? "Additional" : "Plan", Number(j.status || 0)]),
      ["", "TOTAL (rata-rata)", "", total]
    ];
    const wsJobs = XLSX.utils.aoa_to_sheet(jobRows);
    wsJobs["!cols"] = [{ wch: 12 }, { wch: 56 }, { wch: 12 }, { wch: 12 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, wsReport, "Report");
    XLSX.utils.book_append_sheet(wb, wsJobs, "Jobs");
    const buf = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    downloadBlob(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename);
    msg.textContent = "Tersimpan: " + filename + " — cek folder Downloads.";
  } catch (e) {
    msg.textContent = "Download Excel gagal (" + (e && e.message ? e.message : "error") + ") — coba lagi, atau periksa koneksi internet.";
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
document.getElementById("shotExit").addEventListener("click", () => setShotMode(false));
document.getElementById("shotBtn").addEventListener("click", () => saveScreenshot());
document.getElementById("excelBtn").addEventListener("click", () => downloadExcel());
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

loadData();
