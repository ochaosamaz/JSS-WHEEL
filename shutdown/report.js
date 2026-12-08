/* Shutdown — dedicated report component (report.js).
 * Render report TERPISAH dari DOM dashboard: putih, logo DH, biru
 * korporat #087DB8. Warna report tetap di semua tema (lihat report.css).
 * Dipakai untuk: preview di Report Center, capture PNG (clone offscreen
 * lebar tetap), dan export Excel (builder dipertahankan dari app.js lama).
 * Semua angka dihitung dari objek shutdown yang sama dengan dashboard
 * (live Sheet GET dengan fallback snapshot data.json) — tidak ada
 * angka yang di-hardcode di sini.
 * NOTE: fungsi util (avg, fmtDate, fmtDateOnly, autoDurationHours,
 * escHtml) didefinisikan di app.js dan dipakai di sini saat render
 * dipanggil (setelah kedua script termuat). sanitiseFilename
 * didefinisikan di file ini.
 */
function sanitiseFilename(title) {
  return String(title || "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "SHUTDOWN-REPORT";
}
function rptPctClass(v) { return v >= 100 ? "rpt-pct-done" : v <= 0 ? "rpt-pct-none" : "rpt-pct-part"; }
function rptStatusColor(v) { return v >= 100 ? "#16A34A" : v <= 0 ? "#DC2626" : "#D97706"; }
function rptDurDisplay(v) {
  if (v === null || v === undefined || v === "") return '<span class="rpt-flag-amber">durasi belum dicatat</span>';
  return escHtml(String(v)) + " jam";
}
function rptDonutSvg(done, part, none, total, pct) {
  const n = done + part + none;
  const C = 2 * Math.PI * 48;
  const seg = (x) => n ? (x / n) * C : 0;
  return `<svg viewBox="0 0 120 120" role="img" aria-label="Distribusi job">
    <circle cx="60" cy="60" r="48" fill="none" stroke="#E2E8F0" stroke-width="18"/>
    <circle cx="60" cy="60" r="48" fill="none" stroke="#16A34A" stroke-width="18" stroke-dasharray="${seg(done)} ${C - seg(done)}" transform="rotate(-90 60 60)"/>
    <circle cx="60" cy="60" r="48" fill="none" stroke="#D97706" stroke-width="18" stroke-dasharray="${seg(part)} ${C - seg(part)}" stroke-dashoffset="${-seg(done)}" transform="rotate(-90 60 60)"/>
    <circle cx="60" cy="60" r="48" fill="none" stroke="#DC2626" stroke-width="18" stroke-dasharray="${seg(none)} ${C - seg(none)}" stroke-dashoffset="${-seg(done) - seg(part)}" transform="rotate(-90 60 60)"/>
    <text x="60" y="66" text-anchor="middle" font-size="22" font-weight="800" fill="#0F172A">${pct}%</text>
  </svg>`;
}
/* Baris Gantt untuk report bos (dipakai HTML report + sheet Excel).
 * Satu bar per unit: Start → Est. Finish (atau Actual Finish),
 * isi = progress pekerjaan. TIDAK ada bar per job — data sumber
 * tidak punya tanggal per job. Mengembalikan null kalau tidak ada
 * shutdown dengan Start / Est. Finish yang valid. */
function rptGanttRows(cur) {
  const DAY = 86400000;
  const dayStart = (ms) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  const all = (typeof shutdowns !== "undefined" && Array.isArray(shutdowns) && shutdowns.length) ? shutdowns : [cur];
  const rows = [];
  (all || []).forEach(s => {
    if (!s) return;
    const sch = s.schedule || {};
    const startMs = sch.start_datetime ? new Date(sch.start_datetime).getTime() : NaN;
    const estMs = sch.est_finish_datetime ? new Date(sch.est_finish_datetime).getTime() : NaN;
    const actMs = sch.actual_finish_datetime ? new Date(sch.actual_finish_datetime).getTime() : NaN;
    if (isNaN(startMs) || isNaN(estMs) || estMs <= startMs) return;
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
  if (!rows.length) return null;
  const now = Date.now();
  const minStart = Math.min(...rows.map(r => r.startMs));
  const maxDataEnd = Math.max(...rows.map(r => Math.max(r.estMs, isNaN(r.actMs) ? 0 : r.actMs)));
  const rangeStart = dayStart(minStart);
  const rangeEnd = dayStart(Math.max(maxDataEnd, now)) + 2 * DAY; // +1 hari napas setelah hari terakhir
  return { rows, rangeStart, rangeEnd, now, minStart, maxDataEnd, spanDays: (rangeEnd - rangeStart) / DAY };
}
/* Seksi Gantt semua unit untuk report bos (preview, PNG, print).
 * Masuk Mode A dan Mode B — Gantt adalah ringkasan, bukan Scope.
 * Warna solid saja (html2canvas-safe): hijau isi, merah solid untuk
 * ekor lewat Est. Finish, garis putus-putus untuk hari ini. */
function rptGanttHtml(cur) {
  const DAY = 86400000;
  const g = rptGanttRows(cur);
  if (!g) return "";
  const pos = (ms) => Math.max(0, Math.min(100, (ms - g.rangeStart) / (g.rangeEnd - g.rangeStart) * 100));
  const ticks = [];
  if (g.spanDays <= 31) {
    for (let t = g.rangeStart; t < g.rangeEnd; t += DAY) ticks.push(t);
  } else if (g.spanDays <= 90) {
    for (let t = g.rangeStart; t < g.rangeEnd; t += 7 * DAY) ticks.push(t);
  } else {
    const d0 = new Date(g.rangeStart);
    for (let y = d0.getFullYear(), m = d0.getMonth(); ; m++) {
      const t = new Date(y, m, 1).getTime();
      if (t >= g.rangeEnd) break;
      if (t >= g.rangeStart) ticks.push(t);
      if (m === 11) { y++; m = -1; }
    }
  }
  const fmtTick = (ms) => new Date(ms).toLocaleDateString("id-ID", { day: "2-digit", month: "short" });
  const gridHtml = ticks.map(t => `<div class="rpt-g-grid" style="left:${pos(t)}%"></div>`).join("");
  const headHtml = ticks.map(t => `<div class="rpt-g-grid" style="left:${pos(t)}%"></div><div class="rpt-g-tick" style="left:${pos(t)}%">${escHtml(fmtTick(t))}</div>`).join("");
  const todayInRange = g.now >= g.rangeStart && g.now <= g.rangeEnd;
  const todayHtml = todayInRange ? `<div class="rpt-g-today" style="left:${pos(g.now)}%"></div>` : "";
  const todayTag = todayInRange ? `<div class="rpt-g-today-tag" style="left:${pos(g.now)}%">Hari ini</div>` : "";
  const body = g.rows.map(r => {
    const u = r.s.unit || {};
    const finished = !isNaN(r.actMs);
    const overdue = !finished && g.now > r.estMs;
    const endMs = finished ? r.actMs : r.estMs;
    const left = pos(r.startMs);
    const width = Math.max(pos(endMs) - left, 0.8);
    const dates = fmtDateOnly(r.s.schedule.start_datetime) + " → " + fmtDateOnly(finished ? r.s.schedule.actual_finish_datetime : r.s.schedule.est_finish_datetime);
    const statusTxt = finished ? "Selesai" : overdue ? "Terlambat " + fmtHours((g.now - r.estMs) / 3600000) : "Berjalan";
    const statusCls = finished ? "rpt-flag-done" : overdue ? "rpt-flag-red" : "";
    const overdueHtml = overdue
      ? `<div class="rpt-g-overdue" style="left:${pos(r.estMs)}%;width:${Math.max(pos(Math.min(g.now, g.rangeEnd)) - pos(r.estMs), 0.5)}%"></div>`
      : "";
    return `<div class="rpt-g-row">
      <div class="rpt-g-label"><b>${escHtml(u.unit_number || r.s.key)}</b><span>${escHtml([u.model, r.s.title].filter(Boolean).join(" · "))}</span><div class="rpt-g-meta">${escHtml(dates)} · ${r.dur === null || r.dur === undefined ? "–" : r.dur + " jam"} · ${r.done}/${r.total} job</div></div>
      <div class="rpt-g-chart">${gridHtml}${overdueHtml}
        <div class="rpt-g-bar${overdue ? " overdue" : ""}${r.prog <= 0 ? " zero" : ""}" style="left:${left}%;width:${width}%">
          <div class="rpt-g-fill" style="width:${r.prog}%"></div>
          <span class="rpt-g-pct">${r.prog}%</span>
        </div>
        ${todayHtml}
      </div>
      <div class="rpt-g-status ${statusCls}">${escHtml(statusTxt)}</div>
    </div>`;
  }).join("");
  return `<h2 class="rpt-sec">Gantt — Progress Semua Unit</h2>
    <p class="rpt-muted" style="margin-top:0">Mencakup semua shutdown aktif, bukan hanya unit di atas. Bar = Start → Est. Finish, isi bar = progress pekerjaan.</p>
    <div class="rpt-gantt">
      <div class="rpt-g-head"><div class="rpt-g-head-label">Unit</div><div class="rpt-g-head-chart">${headHtml}${todayTag}</div><div class="rpt-g-head-status">Status</div></div>
      ${body}
    </div>
    <p class="rpt-muted">Legenda: <b style="color:#16A34A">hijau</b> = progress selesai · <b style="color:#DC2626">merah</b> = lewat Est. Finish · garis merah putus-putus = hari ini.</p>`;
}
/* Bangun HTML report untuk satu shutdown.
 * opts: { mode: "full"|"summary", title: string, reportDate: "YYYY-MM-DD"|"" } */
function renderReportHtml(cur, opts) {
  opts = opts || {};
  const mode = opts.mode === "summary" ? "summary" : "full";
  const u = cur.unit, s = cur.schedule, jobs = cur.jobs || [];
  const pp = cur.problemPending || { text: "", duration_hours: null };
  const today = cur.todayJobs || [];
  const total = avg(jobs);
  const done = jobs.filter(j => j.status >= 100).length;
  const part = jobs.filter(j => j.status > 0 && j.status < 100).length;
  const none = jobs.filter(j => j.status <= 0).length;
  const dur = autoDurationHours(s);
  const title = (opts.title || "").trim().toUpperCase() || (cur.key + " " + (cur.title || "")).trim().toUpperCase();
  const reportDate = opts.reportDate || s.date_report;
  const todayTotal = today.reduce((a, t) => {
    const d = typeof t === "object" ? Number(t.duration_hours ?? t.duration ?? 0) : 0;
    return a + (isNaN(d) ? 0 : d);
  }, 0);
  const fmtDur = (h) => (h === null || h === undefined || h === "") ? "–" : (Number(h) % 1 === 0 ? Number(h) : Number(h)) + " jam";

  const scopeTable = (list) => `
    <table><thead><tr><th>No</th><th>IR</th><th>Plan Job</th><th>Progress</th></tr></thead>
    <tbody>${list.map(j => `<tr><td>${j.id}</td><td>${escHtml(j.ir || "–")}</td><td>${escHtml(j.name)}</td><td class="${rptPctClass(j.status)}">${Number(j.status || 0)}%</td></tr>`).join("")}</tbody></table>`;
  let scopeHtml = "";
  if (mode === "full") {
    const half = Math.ceil(jobs.length / 2);
    scopeHtml = `<h2 class="rpt-sec">Scope of Job — ${jobs.length} job (urutan asli)</h2>
      <div class="rpt-scope-cols">${scopeTable(jobs.slice(0, half))}${scopeTable(jobs.slice(half))}</div>
      <p class="rpt-muted" style="margin-top:8px">Total (rata-rata): <b>${total}%</b> · Selesai ${done} · Berjalan ${part} · Belum mulai ${none}. Warna: 100% hijau, 1–99% amber, 0% merah.</p>`;
  }

  return `<div class="rpt">
    <div class="rpt-head">
      <img class="rpt-logo" src="../logo.png" alt="Logo DH">
      <div class="rpt-head-titles">
        <div class="rpt-custom-title">${escHtml(title)}</div>
        <div class="rpt-project-title">${escHtml(cur.title || ("Shutdown " + cur.key))}</div>
        <div class="rpt-project-sub">Unit ${escHtml(u.model)} · ${escHtml(u.unit_number)} · SN ${escHtml(u.sn_unit)} · Report Date ${escHtml(fmtDateOnly(reportDate))}</div>
      </div>
    </div>
    <hr class="rpt-divider">
    <h2 class="rpt-sec">Executive Summary</h2>
    <div class="rpt-exec">
      <div>
        <div class="rpt-big">${total}%</div>
        <div class="rpt-bar"><div style="width:${total}%"></div></div>
        <div class="rpt-muted" style="margin-top:6px">Overall Progress — rata-rata % semua job</div>
      </div>
      <div class="rpt-exec-stats">
        <div class="rpt-stat"><div class="l">Completed</div><div class="v">${done} / ${jobs.length}</div><div class="s">job selesai 100%</div></div>
        <div class="rpt-stat"><div class="l">In Progress</div><div class="v">${part}</div><div class="s">job berjalan 1–99%</div></div>
        <div class="rpt-stat"><div class="l">Not Started</div><div class="v">${none}</div><div class="s">job belum mulai 0%</div></div>
        <div class="rpt-stat"><div class="l">Planned Duration</div><div class="v">${dur === null || dur === undefined ? "–" : dur + " jam"}</div><div class="s">Est. Finish − Start (otomatis)</div></div>
        <div class="rpt-stat"><div class="l">Est. Finish</div><div class="v" style="font-size:16px">${escHtml(fmtDate(s.est_finish_datetime))}</div><div class="s">target manual dari laporan</div></div>
        <div class="rpt-stat"><div class="l">Total Delay</div><div class="v">${s.total_delay ?? 0} jam</div><div class="s">Problem / Pending</div></div>
      </div>
    </div>
    <div class="rpt-dist">
      ${rptDonutSvg(done, part, none, jobs.length, total)}
      <ul>
        <li><span class="dot" style="background:#16A34A"></span>Selesai 100% — <b>${done} job</b></li>
        <li><span class="dot" style="background:#D97706"></span>Berjalan 1–99% — <b>${part} job</b></li>
        <li><span class="dot" style="background:#DC2626"></span>Belum mulai 0% — <b>${none} job</b></li>
      </ul>
      <p class="rpt-muted">Donut menunjukkan <b>jumlah job</b> per status; angka tengah (${total}%) adalah rata-rata progress.</p>
    </div>
    <div class="rpt-panels">
      <div>
        <h2 class="rpt-sec">Unit Information</h2>
        <table class="kv"><tbody>
          <tr><td>Model</td><td>${escHtml(u.model)}</td></tr>
          <tr><td>Unit Number</td><td>${escHtml(u.unit_number)}</td></tr>
          <tr><td>SN Unit</td><td>${escHtml(u.sn_unit)}</td></tr>
          <tr><td>HM</td><td>${escHtml(String(u.hm ?? "–"))}</td></tr>
          <tr><td>HM Unit</td><td>${escHtml(String(u.hm_unit ?? "–"))}</td></tr>
        </tbody></table>
      </div>
      <div>
        <h2 class="rpt-sec">Shutdown Schedule</h2>
        <table class="kv"><tbody>
          <tr><td>Report Date</td><td>${escHtml(fmtDateOnly(reportDate))}</td></tr>
          <tr><td>Start Date</td><td>${escHtml(fmtDate(s.start_datetime))}</td></tr>
          <tr><td>Planned Duration</td><td>${dur === null || dur === undefined ? "–" : dur + " jam"}</td></tr>
          <tr><td>Est. Finish</td><td>${escHtml(fmtDate(s.est_finish_datetime))}</td></tr>
          <tr><td>Actual Finish</td><td>${s.actual_finish_datetime ? escHtml(fmtDate(s.actual_finish_datetime)) : "–"}</td></tr>
        </tbody></table>
      </div>
    </div>
    <div class="rpt-panels">
      <div>
        <h2 class="rpt-sec">Problem / Pending</h2>
        <table><thead><tr><th>Problem / Pending</th><th>Duration</th></tr></thead>
        <tbody><tr><td>${pp.text ? escHtml(pp.text) : "–"}</td><td>${rptDurDisplay(pp.duration_hours)}</td></tr></tbody>
        <tfoot><tr><td style="text-align:right">Total Delay</td><td>${s.total_delay ?? 0} jam</td></tr></tfoot></table>
        ${pp.text ? '<p class="rpt-muted" style="margin-top:6px">Status: <b style="color:#B45309">Pending</b> — masih tercantum di Sheet. (Data tidak punya penanda resolved/critical.)</p>' : '<p class="rpt-muted" style="margin-top:6px">Tidak ada Problem / Pending yang tercantum.</p>'}
      </div>
      <div>
        <h2 class="rpt-sec">Today Job</h2>
        <table><thead><tr><th>Today Job</th><th>Duration</th></tr></thead>
        <tbody>${today.length ? today.map(t => {
          const name = typeof t === "string" ? t : (t.name || t.job || "");
          const d = typeof t === "object" ? (t.duration_hours ?? t.duration ?? null) : null;
          return `<tr><td>${escHtml(name)}</td><td>${d === null || d === undefined || d === "" ? "–" : escHtml(String(d)) + " jam"}</td></tr>`;
        }).join("") : '<tr><td>–</td><td>–</td></tr>'}</tbody>
        <tfoot><tr><td style="text-align:right">Total listed duration</td><td>${todayTotal} jam</td></tr></tfoot></table>
        <p class="rpt-muted" style="margin-top:6px">Total = jumlah durasi yang tercantum, bukan waktu kerja yang sudah berjalan.</p>
      </div>
    </div>
    ${rptGanttHtml(cur)}
    ${scopeHtml}
    <div class="rpt-foot"><span>Sumber data utama: Google Sheet “Shutdown DT2445” · Unit ${escHtml(u.unit_number)}${opts.liveNote ? " · " + escHtml(opts.liveNote) : ""}</span><span>Diekspor ${escHtml(new Date().toLocaleDateString("id-ID", { day: "2-digit", month: "long", year: "numeric" }))} · Akses via http — sertifikat https masih dalam perbaikan</span></div>
  </div>`;
}
/* Render preview report ke dalam #reportPreview. */
function renderReportPreview(cur, opts) {
  const host = document.getElementById("reportPreview");
  if (!host) return;
  if (!cur) { host.innerHTML = '<div class="empty">Belum ada shutdown — buat baru lewat + Shutdown Baru (butuh PIN).</div>'; return; }
  host.innerHTML = renderReportHtml(cur, opts);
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
/* Capture PNG dari komponen report khusus (BUKAN DOM dashboard).
 * Clone offscreen dengan lebar target/2 lalu scale 2 → hasil akhir
 * tepat target px (1920 standar / 2560 high-res), tinggi mengikuti
 * isi (tidak dipaksa 16:9). Logo + font ditunggu sebelum capture. */
async function saveReportPng(cur, opts) {
  const msg = document.getElementById("shotMsg");
  const targetW = Number(opts.pngWidth) === 2560 ? 2560 : 1920;
  const cloneW = targetW / 2;
  if (!cur) { msg.textContent = "Belum ada shutdown untuk diunduh."; return; }
  msg.textContent = "Menyiapkan PNG report (" + targetW + " px)…";
  let holder = null;
  try {
    await loadHtml2Canvas();
  } catch (e) {
    msg.textContent = "Gagal memuat html2canvas (cek internet) — dibuka dialog print, pilih Save as PDF, Landscape.";
    window.print();
    return;
  }
  try {
    if (document.fonts && document.fonts.ready) { await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3000))]); }
    holder = document.createElement("div");
    holder.setAttribute("aria-hidden", "true");
    holder.style.cssText = "position:fixed;left:-100000px;top:0;width:" + cloneW + "px;overflow:visible;background:#fff;";
    holder.innerHTML = renderReportHtml(cur, opts);
    const rptEl = holder.firstElementChild;
    rptEl.classList.add("rpt-capture");
    rptEl.style.width = cloneW + "px";
    rptEl.style.maxWidth = "none";
    document.body.appendChild(holder);
    const logoImg = holder.querySelector("img.rpt-logo");
    if (logoImg && !logoImg.complete) {
      await Promise.race([
        new Promise(res => { logoImg.onload = res; logoImg.onerror = res; }),
        new Promise(res => setTimeout(res, 4000))
      ]);
    }
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const canvas = await window.html2canvas(rptEl, { scale: 2, backgroundColor: "#ffffff", useCORS: true, width: cloneW, windowWidth: cloneW });
    const title = (opts.title || "").trim() || ((cur.key + " " + (cur.title || "")).trim());
    const date = new Date().toISOString().slice(0, 10);
    const filename = sanitiseFilename(title) + "_" + date + ".png";
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    msg.textContent = "Tersimpan: " + filename + " (" + canvas.width + "×" + canvas.height + " px) — cek folder Downloads, tinggal kirim ke boss.";
  } catch (e) {
    msg.textContent = "Screenshot gagal (" + (e && e.message ? e.message : "error") + ") — coba lagi, atau pakai print (Ctrl+P, Landscape).";
  } finally {
    if (holder && holder.parentNode) holder.parentNode.removeChild(holder);
  }
}

/* ---------- Download Excel (.xlsx) — dipertahankan dari app.js lama ----------
 * SheetJS Community Edition tidak bisa menulis style sel (font, fill,
 * border diabaikan saat write), jadi export ini pakai ExcelJS 4.4.0
 * yang mendukung styling penuh di browser.
 */
function loadExcelJS() {
  if (window.ExcelJS) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js";
    s.onload = resolve;
    s.onerror = () => reject(new Error("ExcelJS gagal dimuat"));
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
// Fallback kalau CDN ExcelJS gagal: unduh daftar job sebagai CSV.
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
// Warna sama seperti web: biru header tabel, hijau 100%, merah 0%, oranye 1–99%.
const XL_BLUE = "2563EB";
const XL_BLUE_DARK = "1E3A8A";
const XL_GREY = "6B7280";
const XL_LINE = "D1D5DB";
function xlThinBorder() {
  const side = { style: "thin", color: { argb: "FF" + XL_LINE } };
  return { top: side, left: side, bottom: side, right: side };
}
function xlFill(hex) {
  return { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + hex } };
}
function xlStatusFill(status) {
  return xlFill(status >= 100 ? "16A34A" : status <= 0 ? "DC2626" : "EA580C");
}
// Baris header tabel: teks putih tebal di atas biru.
function xlStyleHeaderRow(row, ncols) {
  for (let c = 1; c <= ncols; c++) {
    const cell = row.getCell(c);
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    cell.fill = xlFill(XL_BLUE);
    cell.border = xlThinBorder();
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  }
}
// Judul seksi ("1 Unit", "Progress Job", ...): biru tua tebal + garis bawah biru.
function xlSectionRow(ws, rowNum, text) {
  ws.mergeCells(rowNum, 1, rowNum, 6);
  const cell = ws.getCell(rowNum, 1);
  cell.value = text;
  cell.font = { bold: true, size: 14, color: { argb: "FF" + XL_BLUE_DARK } };
  cell.alignment = { vertical: "middle" };
  for (let c = 1; c <= 6; c++) {
    ws.getCell(rowNum, c).border = { bottom: { style: "medium", color: { argb: "FF" + XL_BLUE } } };
  }
  ws.getRow(rowNum).height = 22;
}
// Baris label: nilai — dipakai blok 1 Unit & jadwal & Progress.
// Label di kolom A:B (merged), nilai di kolom C:F (merged).
function xlLabelRow(ws, rowNum, label, value, boldValue) {
  ws.mergeCells(rowNum, 1, rowNum, 2);
  ws.mergeCells(rowNum, 3, rowNum, 6);
  const lc = ws.getCell(rowNum, 1);
  lc.value = label;
  lc.font = { bold: true, size: 11 };
  lc.alignment = { vertical: "middle" };
  const vc = ws.getCell(rowNum, 3);
  vc.value = value;
  vc.font = { bold: !!boldValue, size: boldValue ? 16 : 11 };
  vc.alignment = { vertical: "middle", wrapText: true };
  for (let c = 1; c <= 6; c++) ws.getCell(rowNum, c).border = xlThinBorder();
}
// Tinggi baris untuk teks yang di-wrap: perkirakan jumlah baris dari
// panjang teks vs lebar kolom (satuan karakter), minimal 1 baris.
function xlWrappedHeight(text, widthChars) {
  const len = String(text ?? "").length;
  return Math.max(15, Math.ceil(len / Math.max(8, widthChars)) * 15);
}
// Bangun workbook Excel untuk shutdown yang sedang tampil.
// Sheet "Report" cerminan report di layar, sheet "Jobs" daftar job + TOTAL.
function buildExcelWorkbook(cur) {
  const u = cur.unit, s = cur.schedule, jobs = cur.jobs || [];
  const pp = cur.problemPending || { text: "", duration_hours: null };
  const today = cur.todayJobs || [];
  const total = avg(jobs);
  const done = jobs.filter(j => j.status >= 100).length;
  const part = jobs.filter(j => j.status > 0 && j.status < 100).length;
  const none = jobs.filter(j => j.status <= 0).length;

  const wb = new ExcelJS.Workbook();
  wb.creator = "Shutdown Report";
  wb.created = new Date();

  /* ----- Sheet "Report" ----- */
  const ws = wb.addWorksheet("Report");
  // A No/label (8) — B IR (14) — C Plan Job (30) — D SN Unit (22) — E Kind (14) — F Status (12)
  // Kolom Plan Job di tabel Scope memakai C:D merged (52 karakter),
  // jadi nama job terpanjang pun muat satu baris, tidak terpotong.
  ws.columns = [
    { width: 8 }, { width: 14 }, { width: 30 }, { width: 22 }, { width: 14 }, { width: 12 }
  ];
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  ws.pageMargins = { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 };
  ws.views = [{ state: "frozen", ySplit: 2 }];

  let r = 1;
  // Judul + subjudul: masing-masing SATU sel merged (dulu subjudul
  // terpecah jadi dua sel sehingga tampil terpotong).
  ws.mergeCells(r, 1, r, 6);
  const titleCell = ws.getCell(r, 1);
  titleCell.value = (cur.key + " " + (cur.title || "")).trim().toUpperCase();
  titleCell.font = { bold: true, size: 16, color: { argb: "FF" + XL_BLUE_DARK } };
  titleCell.alignment = { vertical: "middle" };
  ws.getRow(r).height = 24;
  r++;
  ws.mergeCells(r, 1, r, 6);
  const subCell = ws.getCell(r, 1);
  subCell.value = "Unit " + u.model + " · " + u.unit_number + " · SN " + u.sn_unit + " · Date Report " + fmtDateOnly(s.date_report) + " · Progress " + total + "%";
  subCell.font = { size: 11, color: { argb: "FF" + XL_GREY } };
  subCell.alignment = { vertical: "middle" };
  ws.getRow(r).height = 18;
  r++;
  r++; // baris kosong

  // 1 Unit
  xlSectionRow(ws, r, "1 Unit"); r++;
  ws.mergeCells(r, 1, r, 2); ws.getCell(r, 1).value = "Model";
  ws.getCell(r, 3).value = "Unit Number";
  ws.getCell(r, 4).value = "SN Unit";
  ws.mergeCells(r, 5, r, 6); ws.getCell(r, 5).value = "HM";
  xlStyleHeaderRow(ws.getRow(r), 6); r++;
  ws.mergeCells(r, 1, r, 2); ws.getCell(r, 1).value = u.model;
  ws.getCell(r, 3).value = u.unit_number;
  ws.getCell(r, 4).value = u.sn_unit;
  ws.mergeCells(r, 5, r, 6); ws.getCell(r, 5).value = (u.hm ?? "–");
  for (let c = 1; c <= 6; c++) {
    const cell = ws.getCell(r, c);
    cell.border = xlThinBorder();
    cell.font = { size: 11 };
    cell.alignment = { vertical: "middle", wrapText: true };
  }
  r++;
  xlLabelRow(ws, r, "HM Unit", u.hm_unit ?? "–"); r++;
  xlLabelRow(ws, r, "Unit Code", u.unit_code ?? "–"); r++;
  r++; // baris kosong
  xlLabelRow(ws, r, "Date Report", fmtDateOnly(s.date_report)); r++;
  xlLabelRow(ws, r, "Unit Code", u.unit_code ?? "–"); r++;
  xlLabelRow(ws, r, "HM Unit", u.hm_unit ?? "–"); r++;
  xlLabelRow(ws, r, "Start Date", fmtDate(s.start_datetime)); r++;
  xlLabelRow(ws, r, "Duration", (autoDurationHours(s) ?? "–") + " jam"); r++;
  xlLabelRow(ws, r, "Est. Finish", fmtDate(s.est_finish_datetime)); r++;
  xlLabelRow(ws, r, "Actual Finish", s.actual_finish_datetime ? fmtDate(s.actual_finish_datetime) : "–"); r++;
  r++; // baris kosong

  // Progress Job
  xlSectionRow(ws, r, "Progress Job"); r++;
  xlLabelRow(ws, r, "Progress Job", total + "%", true); r++;
  xlLabelRow(ws, r, "Selesai 100%", done + " job"); r++;
  xlLabelRow(ws, r, "Berjalan 1–99%", part + " job"); r++;
  xlLabelRow(ws, r, "Belum mulai 0%", none + " job"); r++;
  xlLabelRow(ws, r, "Total Job", jobs.length + " job");
  ws.getCell(r, 1).font = { bold: true, size: 11 };
  ws.getCell(r, 3).font = { bold: true, size: 11 };
  r++;
  r++; // baris kosong

  // Problem/Pending
  xlSectionRow(ws, r, "Problem/Pending"); r++;
  ws.mergeCells(r, 1, r, 3); ws.getCell(r, 1).value = "Problem/Pending";
  ws.mergeCells(r, 4, r, 6); ws.getCell(r, 4).value = "Duration (Hours)";
  xlStyleHeaderRow(ws.getRow(r), 6); r++;
  ws.mergeCells(r, 1, r, 3);
  const ppCell = ws.getCell(r, 1);
  ppCell.value = pp.text || "–";
  ppCell.font = { size: 11 };
  ppCell.alignment = { vertical: "middle", wrapText: true };
  ws.mergeCells(r, 4, r, 6);
  const ppDur = ws.getCell(r, 4);
  ppDur.value = (pp.duration_hours === null || pp.duration_hours === undefined || pp.duration_hours === "") ? "–" : pp.duration_hours;
  ppDur.font = { size: 11 };
  ppDur.alignment = { vertical: "middle", horizontal: "center" };
  for (let c = 1; c <= 6; c++) ws.getCell(r, c).border = xlThinBorder();
  ws.getRow(r).height = xlWrappedHeight(ppCell.value, 52);
  r++;
  xlLabelRow(ws, r, "Total Delay", (s.total_delay ?? 0)); r++;
  r++; // baris kosong

  // Today Job
  xlSectionRow(ws, r, "Today Job"); r++;
  ws.mergeCells(r, 1, r, 3); ws.getCell(r, 1).value = "Today Job";
  ws.mergeCells(r, 4, r, 6); ws.getCell(r, 4).value = "Duration (Hours)";
  xlStyleHeaderRow(ws.getRow(r), 6); r++;
  const todayRows = today.length ? today.map(t => {
    const name = typeof t === "string" ? t : (t.name || t.job || "");
    const dur = typeof t === "object" ? (t.duration_hours ?? t.duration ?? "–") : "–";
    return [name, dur];
  }) : [["–", "–"]];
  todayRows.forEach(([name, dur]) => {
    ws.mergeCells(r, 1, r, 3);
    const nc = ws.getCell(r, 1);
    nc.value = name;
    nc.font = { size: 11 };
    nc.alignment = { vertical: "middle", wrapText: true };
    ws.mergeCells(r, 4, r, 6);
    const dc = ws.getCell(r, 4);
    dc.value = dur;
    dc.font = { size: 11 };
    dc.alignment = { vertical: "middle", horizontal: "center" };
    for (let c = 1; c <= 6; c++) ws.getCell(r, c).border = xlThinBorder();
    ws.getRow(r).height = xlWrappedHeight(name, 52);
    r++;
  });
  r++; // baris kosong

  // Scope of Job
  xlSectionRow(ws, r, "Scope of Job"); r++;
  const sh = ws.getRow(r);
  sh.getCell(1).value = "No";
  sh.getCell(2).value = "IR";
  ws.mergeCells(r, 3, r, 4); sh.getCell(3).value = "Plan Job";
  sh.getCell(5).value = "Kind";
  sh.getCell(6).value = "Status (%)";
  xlStyleHeaderRow(sh, 6);
  ws.getRow(r).height = 30;
  r++;
  jobs.forEach(j => {
    const row = ws.getRow(r);
    row.getCell(1).value = j.id;
    row.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
    row.getCell(2).value = j.ir || "";
    row.getCell(2).alignment = { vertical: "middle", horizontal: "center" };
    ws.mergeCells(r, 3, r, 4);
    row.getCell(3).value = j.name;
    row.getCell(3).alignment = { vertical: "middle", wrapText: true };
    row.getCell(5).value = j.kind === "additional" ? "Additional" : "Plan";
    row.getCell(5).alignment = { vertical: "middle", horizontal: "center" };
    const st = Number(j.status || 0);
    const sc = row.getCell(6);
    sc.value = st;
    sc.numFmt = '0"%"';
    sc.fill = xlStatusFill(st);
    sc.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    sc.alignment = { vertical: "middle", horizontal: "center" };
    for (let c = 1; c <= 6; c++) {
      const cell = row.getCell(c);
      cell.border = xlThinBorder();
      if (!cell.font) cell.font = { size: 11 };
    }
    ws.getRow(r).height = xlWrappedHeight(j.name, 52);
    r++;
  });
  // TOTAL (rata-rata)
  ws.mergeCells(r, 3, r, 4);
  const totLabel = ws.getCell(r, 3);
  totLabel.value = "TOTAL (rata-rata)";
  totLabel.font = { bold: true, size: 11 };
  totLabel.alignment = { vertical: "middle", horizontal: "right" };
  const totVal = ws.getCell(r, 6);
  totVal.value = total;
  totVal.numFmt = '0"%"';
  totVal.fill = xlStatusFill(total);
  totVal.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  totVal.alignment = { vertical: "middle", horizontal: "center" };
  for (let c = 1; c <= 6; c++) ws.getCell(r, c).border = xlThinBorder();

  /* ----- Sheet "Jobs": satu baris per job + TOTAL ----- */
  const wj = wb.addWorksheet("Jobs");
  wj.columns = [
    { width: 6 }, { width: 14 }, { width: 55 }, { width: 14 }, { width: 12 }
  ];
  wj.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  wj.pageMargins = { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 };
  wj.views = [{ state: "frozen", ySplit: 1 }];
  const jh = wj.addRow(["No", "IR", "Plan Job", "Kind", "Status (%)"]);
  xlStyleHeaderRow(jh, 5);
  jobs.forEach(j => {
    const row = wj.addRow([j.id, j.ir || "", j.name, j.kind === "additional" ? "Additional" : "Plan", Number(j.status || 0)]);
    row.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
    row.getCell(2).alignment = { vertical: "middle", horizontal: "center" };
    row.getCell(3).alignment = { vertical: "middle", wrapText: true };
    row.getCell(4).alignment = { vertical: "middle", horizontal: "center" };
    const sc = row.getCell(5);
    sc.numFmt = '0"%"';
    sc.fill = xlStatusFill(Number(j.status || 0));
    sc.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    sc.alignment = { vertical: "middle", horizontal: "center" };
    for (let c = 1; c <= 5; c++) {
      const cell = row.getCell(c);
      cell.border = xlThinBorder();
      if (!cell.font) cell.font = { size: 11 };
    }
    row.height = xlWrappedHeight(j.name, 55);
  });
  const jt = wj.addRow(["", "", "TOTAL (rata-rata)", "", total]);
  jt.getCell(3).font = { bold: true, size: 11 };
  jt.getCell(3).alignment = { vertical: "middle", horizontal: "right" };
  const jts = jt.getCell(5);
  jts.numFmt = '0"%"';
  jts.fill = xlStatusFill(total);
  jts.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  jts.alignment = { vertical: "middle", horizontal: "center" };
  for (let c = 1; c <= 5; c++) jt.getCell(c).border = xlThinBorder();

  /* ----- Sheet "Gantt": satu baris per unit + bar visual per hari ----- */
  const g = rptGanttRows(cur);
  if (g) {
    const DAY = 86400000;
    const dayStart = (ms) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
    // Kolom hari: harian kalau rentang <= 45 hari, mingguan kalau lebih.
    const stepDays = g.spanDays <= 45 ? 1 : 7;
    const nDayCols = Math.ceil(g.spanDays / stepDays);
    const wg = wb.addWorksheet("Gantt");
    wg.columns = [
      { width: 12 }, { width: 26 }, { width: 13 }, { width: 13 }, { width: 11 }, { width: 10 }, { width: 14 }
    ].concat(Array.from({ length: nDayCols }, () => ({ width: 3.2 })));
    wg.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    wg.pageMargins = { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 };
    wg.views = [{ state: "frozen", xSplit: 7, ySplit: 3 }];
    let gr = 1;
    wg.mergeCells(gr, 1, gr, 7 + nDayCols);
    const gt = wg.getCell(gr, 1);
    gt.value = "Gantt — Progress Semua Unit";
    gt.font = { bold: true, size: 14, color: { argb: "FF" + XL_BLUE_DARK } };
    wg.getRow(gr).height = 22;
    gr++;
    wg.mergeCells(gr, 1, gr, 7 + nDayCols);
    const gs = wg.getCell(gr, 1);
    gs.value = fmtDateOnly(g.minStart) + " → " + fmtDateOnly(g.maxDataEnd) + " · Bar = Start → Est. Finish, isi hijau = progress";
    gs.font = { size: 11, color: { argb: "FF" + XL_GREY } };
    gr++;
    const gh = wg.getRow(gr);
    ["Unit", "Judul", "Start", "Est. Finish", "Durasi (jam)", "Progress", "Status"].forEach((h, i) => { gh.getCell(i + 1).value = h; });
    for (let d = 0; d < nDayCols; d++) {
      const c = gh.getCell(8 + d);
      c.value = new Date(g.rangeStart + d * stepDays * DAY);
      c.numFmt = "dd mmm";
    }
    xlStyleHeaderRow(gh, 7 + nDayCols);
    gh.height = 30;
    gr++;
    g.rows.forEach(r => {
      const row = wg.getRow(gr);
      const u = r.s.unit || {};
      const finished = !isNaN(r.actMs);
      const overdue = !finished && g.now > r.estMs;
      const endMs = finished ? r.actMs : r.estMs;
      const doneEndMs = r.startMs + (endMs - r.startMs) * (r.prog / 100);
      row.getCell(1).value = u.unit_number || r.s.key;
      row.getCell(2).value = r.s.title || "";
      row.getCell(3).value = new Date(r.startMs);
      row.getCell(3).numFmt = "dd mmm yyyy";
      row.getCell(4).value = new Date(endMs);
      row.getCell(4).numFmt = "dd mmm yyyy";
      row.getCell(5).value = r.dur ?? "–";
      const pc = row.getCell(6);
      pc.value = r.prog;
      pc.numFmt = '0"%"';
      pc.fill = xlStatusFill(r.prog);
      pc.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
      pc.alignment = { vertical: "middle", horizontal: "center" };
      row.getCell(7).value = finished ? "Selesai" : overdue ? "Terlambat" : "Berjalan";
      for (let c = 1; c <= 7; c++) {
        const cell = row.getCell(c);
        cell.border = xlThinBorder();
        cell.font = cell.font || { size: 11 };
        cell.alignment = cell.alignment || { vertical: "middle" };
      }
      // Bar visual: biru muda = rencana, hijau = progress, merah = lewat Est. Finish.
      // (Batas hari dipakai supaya bar tidak terpotong setengah hari.)
      for (let d = 0; d < nDayCols; d++) {
        const cellStart = g.rangeStart + d * stepDays * DAY;
        const cell = row.getCell(8 + d);
        cell.border = xlThinBorder();
        if (cellStart >= dayStart(r.startMs) && cellStart < dayStart(endMs) + (stepDays > 1 ? stepDays * DAY : DAY)) {
          cell.fill = xlFill("DBEAFE");
          if (cellStart < doneEndMs) cell.fill = xlFill("16A34A");
        }
        // Ekor merah jalan terus sampai hari ini, juga di luar bar rencana.
        if (!finished && cellStart >= dayStart(r.estMs) && cellStart < dayStart(g.now)) cell.fill = xlFill("DC2626");
      }
      row.height = 18;
      gr++;
    });
  }

  return wb;
}
async function downloadExcel(cur) {
  const msg = document.getElementById("shotMsg");
  if (!cur) { msg.textContent = "Belum ada shutdown untuk diunduh."; return; }
  const date = new Date().toISOString().slice(0, 10);
  const filename = sanitiseFilename(cur.unit.unit_number + "-REPORT") + "_" + date + ".xlsx";
  msg.textContent = "Menyiapkan file Excel…";
  try {
    await loadExcelJS();
  } catch (e) {
    const csvFile = downloadJobsCsv(cur, date);
    msg.textContent = "Library Excel gagal dimuat (cek internet) — sebagai gantinya diunduh CSV: " + csvFile + " — cek folder Downloads.";
    return;
  }
  try {
    const wb = buildExcelWorkbook(cur);
    const buf = await wb.xlsx.writeBuffer();
    downloadBlob(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename);
    msg.textContent = "Tersimpan: " + filename + " — cek folder Downloads.";
  } catch (e) {
    msg.textContent = "Download Excel gagal (" + (e && e.message ? e.message : "error") + ") — coba lagi, atau periksa koneksi internet.";
  }
}
