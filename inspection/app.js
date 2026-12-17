/* Monitoring Backlog Wheel — public site (redesign 2026-12-03).
 * Data: data.json snapshot, atau live dari Google Sheet via Apps Script
 * kalau APPS_SCRIPT_URL di config.js sudah diisi. Upload Excel harian:
 * PIN-gated, PIN dicek server-side di Apps Script (sama seperti situs
 * Shutdown). View-only publik, tanpa login.
 *
 * STRUKTUR FILE:
 *  - Bagian A: state, helper umum, tema, chart loader, agregasi data.
 *  - Bagian B: parser Excel (parseInspectionWorkbook dkk.) — DIPERTAHANKAN
 *    verbatim dari versi sebelumnya, sudah terverifikasi terhadap file
 *    asli 3 Des 2026 (619 order / 2.228 baris / 304 Done).
 *  - Bagian C: live sync + upload panel — DIPERTAHANKAN (fetchLive,
 *    postToScript, refreshUploadPanel, unlock/lock, loadSheetJS, uploadExcel).
 *  - Bagian D: router hash + renderer semua halaman + init.
 */
const CFG = window.INSPECTION_CONFIG || { APPS_SCRIPT_URL: "" };
let DATA = null;
let sessionPin = "", uploadUnlocked = false, liveNote = "", liveOk = false;
let syncAt = null; // waktu fetchLive terakhir berhasil
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const fmtRp = n => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n || 0);
const fmtM = n => "Rp " + (n / 1e9).toFixed(1) + " M";
const fmtNum = n => (n ?? 0).toLocaleString("id-ID");
const fmtDate = s => { if (!s) return "—"; const d = new Date(s + "T00:00:00"); if (isNaN(d)) return s; return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }); };
const fmtDateTime = s => { if (!s) return "—"; const d = new Date(s); if (isNaN(d)) return s; return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) + " " + d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }); };
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const pill = s => `<span class="pill st-${esc(String(s).replace(/ /g, ""))}">${esc(s)}</span>`;
const normPn = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/* ---------- Tema ---------- */
function getTheme() { return localStorage.getItem("insp-theme") || "dark"; }
function applyTheme(t) {
  document.documentElement.setAttribute("data-theme", t);
  localStorage.setItem("insp-theme", t);
  const cur = $("#themeCurrent"); if (cur) cur.textContent = t === "light" ? "Light" : "Dark";
  $$(".theme-opt").forEach(b => b.classList.toggle("active", b.dataset.themeOpt === t));
}
function toggleTheme() { applyTheme(getTheme() === "dark" ? "light" : "dark"); renderCurrent(); }

/* ---------- Chart (ECharts via CDN, dengan fallback) ---------- */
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
function renderChart(elId, option) {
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
  }).catch(() => {
    el.innerHTML = '<div class="chart-empty">Chart tidak dapat dimuat (CDN tidak terjangkau). Data tetap tersedia di tabel &amp; kartu di halaman ini.</div>';
  });
}
function resizeCharts() { Object.values(_charts).forEach(c => { try { c.resize(); } catch (e) { } }); }
window.addEventListener("resize", resizeCharts);

/* ---------- Agregasi data (semua dihitung dinamis dari DATA) ---------- */
function orders() { return DATA ? DATA.orders : []; }
function allLines() { return orders().flatMap(o => o.lines); }
function lineIsDone(l) { return l.status === "Done Supply" || l.status === "Executed"; }
function lineDone(o) { return o.lines.filter(lineIsDone).length; }
function orderOutstanding(o) {
  const doneVal = o.lines.filter(lineIsDone).reduce((a, l) => a + (l.actPrice || 0), 0);
  return Math.max(0, (o.totalPrice || 0) - doneVal);
}
function totalOutstanding() { return orders().reduce((a, o) => a + orderOutstanding(o), 0); }
function totalValue() { return orders().reduce((a, o) => a + (o.totalPrice || 0), 0); }
const STAGES = [
  { k: "No Status", color: "#64748B", tip: "Order tanpa IR — belum terikat ke Inspection Request." },
  { k: "Waiting RO", color: "#38BDF8", tip: "Belum ada PO. RO masih diproses (STORES / PURCHASING) atau belum dibuat." },
  { k: "Waiting Supply", color: "#F59E0B", tip: "Sudah ada PO, tapi belum ada barang yang diterima (Received 0)." },
  { k: "Partial Received", color: "#2DD4BF", tip: "PO sudah diterima sebagian (0 < Received < Order)." },
  { k: "Sebagian Done", color: "#A78BFA", tip: "Sebagian baris part sudah Done Supply, sebagian belum." },
  { k: "Done Supply", color: "#22C55E", tip: "Semua baris part sudah Done Supply / Executed." },
  { k: "Cancelled", color: "#EF4444", tip: "Order dengan RO CANCELLED. Di UI lama kategori ini tidak ditampilkan sehingga jumlah kategori pipeline tampak kurang dari total order." }
];
const STAGE_COLOR = Object.fromEntries(STAGES.map(s => [s.k, s.color]));
function statusCounts() {
  const c = {};
  orders().forEach(o => { c[o.status] = (c[o.status] || 0) + 1; });
  return c;
}
function lineStatusCounts() {
  const c = {};
  allLines().forEach(l => { c[l.status] = (c[l.status] || 0) + 1; });
  return c;
}
function brandStats() {
  const by = {};
  allLines().forEach(l => {
    const b = (l.brand || "").trim() || "—";
    const s = by[b] = by[b] || { brand: b, lines: 0, orders: new Set(), irs: new Set(), done: 0, outstanding: 0 };
    s.lines++; s.orders.add(l.ir || l.unit); if (l.ir) s.irs.add(l.ir);
    if (lineIsDone(l)) s.done++;
  });
  orders().forEach(o => {
    const b = (o.brand || "").trim() || "—";
    if (by[b]) by[b].outstanding += orderOutstanding(o);
  });
  return Object.values(by).sort((a, b) => b.lines - a.lines);
}
function matStats() {
  const lines = allLines();
  const non = lines.filter(l => (l.mat || "").toUpperCase().includes("NON")).length;
  const mat = lines.filter(l => /^\s*MATERIAL/i.test(l.mat || "")).length;
  return { mat, non, other: lines.length - mat - non, total: lines.length };
}
function dailySeries() {
  const byDay = {};
  allLines().forEach(l => { if (!l.date || !l.wo) return; (byDay[l.date] = byDay[l.date] || new Set()).add(l.wo); });
  const days = Object.keys(byDay).sort().map(d => ({ date: d, n: byDay[d].size }));
  return { days, last: days.length ? days[days.length - 1] : null };
}
function topUnits(n = 10) {
  const by = {};
  allLines().forEach(l => { if (!l.wo || !l.unit) return; (by[l.unit] = by[l.unit] || new Set()).add(l.wo); });
  return Object.entries(by).map(([u, s]) => ({ unit: u, n: s.size })).sort((a, b) => b.n - a.n).slice(0, n);
}
function unitStats() {
  const by = {};
  orders().forEach(o => {
    const u = o.unit || "—";
    const s = by[u] = by[u] || { unit: u, brand: o.brand || "", orders: [], irs: new Set(), wos: new Set(), lines: 0, done: 0, outstanding: 0, poOrders: 0, status: {}, eta: null };
    s.orders.push(o);
    if (o.ir) s.irs.add(o.ir);
    s.lines += o.totalLines; s.done += lineDone(o);
    s.outstanding += orderOutstanding(o);
    if (o.po) s.poOrders++;
    s.status[o.status] = (s.status[o.status] || 0) + 1;
    if (o.etaDate && (!s.eta || o.etaDate < s.eta.date)) s.eta = { date: o.etaDate, label: o.etaLabel || "ETA", po: o.po || "" };
    o.lines.forEach(l => { if (l.wo) s.wos.add(l.wo); });
  });
  return Object.values(by).map(s => ({
    ...s, orderCount: s.orders.length, irCount: s.irs.size, woCount: s.wos.size,
    progress: s.lines ? Math.round(s.done / s.lines * 100) : 0,
    poCoverage: s.orders.length ? Math.round(s.poOrders / s.orders.length * 100) : 0
  }));
}
function etaLines() {
  return allLines().filter(l => l.etaDate).map(l => ({ ...l })).sort((a, b) => a.etaDate < b.etaDate ? -1 : 1);
}
function snapshotDate() { return (DATA && DATA.meta && DATA.meta.snapshot) || ""; }
function roSummary(o) {
  const s = [...new Set(o.lines.map(l => l.ro).filter(r => r && r !== "0"))];
  return s.length ? s.join(", ") : "Belum ada RO";
}

/* ---------- Bagian B: parser Excel (dipertahankan verbatim) ---------- */
function numOr(v,fallback){
  if(v===null||v===undefined||v==="") return fallback;
  if(typeof v==="number") return v;
  const n=Number(String(v).replace(",","."));
  return isNaN(n)?fallback:n;
}
function strVal(v){return v===null||v===undefined?"":String(v).trim();}
function excelDateToISO(v){
  if(v===null||v===undefined||v==="") return "";
  if(v instanceof Date&&!isNaN(v)) return v.getUTCFullYear()+"-"+String(v.getUTCMonth()+1).padStart(2,"0")+"-"+String(v.getUTCDate()).padStart(2,"0");
  if(typeof v==="number"){
    if(v>=20000&&v<80000){const d=new Date(Math.round((v-25569)*86400000));return d.toISOString().slice(0,10);}
    const s=String(Math.round(v));
    if(/^(19|20)\d{6}$/.test(s)) return s.slice(0,4)+"-"+s.slice(4,6)+"-"+s.slice(6,8);
    return "";
  }
  const s=String(v).trim();
  if(/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0,10);
  if(/^(19|20)\d{6}$/.test(s)) return s.slice(0,4)+"-"+s.slice(4,6)+"-"+s.slice(6,8);
  if(/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(s)){const p=s.split("/");return p[2]+"-"+p[1].padStart(2,"0")+"-"+p[0].padStart(2,"0");}
  return "";
}
// Pembulatan ala Python round() (banker's rounding: 12.5 -> 12) supaya
// progress % sama persis dengan data.json snapshot yang dibuat Python.
function pyRound(n){const f=Math.floor(n),d=n-f;if(d<0.5)return f;if(d>0.5)return f+1;return f%2===0?f:f+1;}
function fmtInt(n){return Number.isInteger(n)?String(n):String(n);}
function sheetRows(wb,name,headerIndex){
  const ws=wb.Sheets[name];
  if(!ws) return [];
  const rows=XLSX.utils.sheet_to_json(ws,{header:1,defval:null,raw:true});
  // Sel formula yang error (#REF! dsb.) dibuang sheet_to_json (null),
  // padahal teks formatnya ("#REF!") adalah data yang tampil di Excel.
  // Kembalikan dari properti w sel tersebut.
  Object.keys(ws).forEach(addr=>{
    if(addr[0]==="!")return;
    const cell=ws[addr];
    if(!cell||cell.t!=="e")return;
    const rc=XLSX.utils.decode_cell(addr);
    if(rows[rc.r])rows[rc.r][rc.c]=cell.w||"#REF!";
  });
  return rows.slice(headerIndex+1);
}
// Peta nama kolom -> indeks, dari baris header sheet (headerIndex 0-based).
// Dipakai supaya parser tahan kalau file Excel disisipi kolom baru
// (mis. file 3 Des 2026 menyisipkan kolom "ACUAX" di posisi 3 MASTER DATA,
// menggeser semua kolom setelahnya +1 dan merusak parser indeks-tetap).
// Cari baris header sheet dengan memindai baris-baris awal sampai ketemu
// nama kolom wajib (normalisasi: trim + huruf besar). Perlu karena posisi
// baris header bisa berubah antar file — mis. file 3 Des 2026: header 14V
// pindah dari baris 5 ke baris 2 (baris 1 jadi deret nomor kolom), sehingga
// headerMap dengan indeks tetap malah membaca baris data sebagai header
// dan join 14V (Received Qty + ETA/Promise) gagal total. fallbackIdx dipakai
// kalau tidak ada baris yang cocok (format file lama).
function findHeaderRow(wb,name,mustHave,fallbackIdx){
  const ws=wb.Sheets[name];
  if(!ws) return fallbackIdx;
  const rows=XLSX.utils.sheet_to_json(ws,{header:1,defval:null,raw:true});
  for(let i=0;i<Math.min(rows.length,12);i++){
    const r=rows[i]||[];
    const keys=new Set(r.filter(v=>v!==null&&v!==undefined).map(v=>String(v).trim().toUpperCase()));
    if(mustHave.every(k=>keys.has(k))) return i;
  }
  return fallbackIdx;
}
function headerMap(wb,name,headerIndex){
  const ws=wb.Sheets[name];
  if(!ws) return {};
  const rows=XLSX.utils.sheet_to_json(ws,{header:1,defval:null,raw:true});
  const h=rows[headerIndex]||[];
  const m={};
  h.forEach((v,i)=>{
    if(v===null||v===undefined) return;
    const k=String(v).trim().toUpperCase();
    if(!(k in m)) m[k]=i;
  });
  return m;
}
function parseInspectionWorkbook(XLSX,wb,filename){
  const ID_MONTHS=["Jan","Feb","Mar","Apr","Mei","Jun","Jul","Agu","Sep","Okt","Nov","Des"];
  // SUMMARY: KPI + tahun/bulan/week
  const sumRows=XLSX.utils.sheet_to_json(wb.Sheets["SUMMARY"]||{},{header:1,defval:null,raw:true});
  let meta={title:"MONITORING BACKLOG WHEEL | OPERATIONS CONTROL",year:2026,month:"November",week:44,
    totalFinding:0,totalIR:0,material:0,nonMaterial:0,executedWO:0,
    targetDaily:13,targetWeekly:94,targetMonthly:400,source:filename||"",snapshot:"",rows:0,orders:0,irOrders:0,unassignedGroups:0,generated:""};
  for(let i=0;i<sumRows.length;i++){
    const r=sumRows[i]||[];
    if(r[1]==="YEAR"||r[0]==="YEAR"){meta.year=numOr(r[2],meta.year);meta.month=strVal(r[5])||meta.month;meta.week=numOr(r[8],meta.week);}
    // Baris KPI SUMMARY: label di kolom B/G/L/Q (indeks 1/6/11/16),
    // nilainya di baris berikutnya pada kolom yang sama.
    if(r[1]==="TOTAL FINDING"&&sumRows[i+1]){const v=sumRows[i+1];meta.totalFinding=numOr(v[1],0);meta.material=numOr(v[6],0);meta.nonMaterial=numOr(v[11],0);meta.executedWO=numOr(v[16],0);}
  }
  // TARGET SETTING
  const tgtRows=XLSX.utils.sheet_to_json(wb.Sheets["TARGET SETTING"]||{},{header:1,defval:null,raw:true});
  tgtRows.forEach(r=>{if(!r)return;
    if(strVal(r[0])==="Daily Target")meta.targetDaily=numOr(r[1],meta.targetDaily);
    if(strVal(r[0])==="Weekly Target")meta.targetWeekly=numOr(r[1],meta.targetWeekly);
    if(strVal(r[0])==="Monthly Target")meta.targetMonthly=numOr(r[1],meta.targetMonthly);});
  // WHS: Stock Code (kol C) -> Total SOH (kol N). Sekalian simpan daftar WHS
  // lengkap untuk Cek Stok Gudang: Part Number ada di kol D, Stock Code kol C.
  const whs={};const whsList=[];
  sheetRows(wb,"WHS",1).forEach(r=>{if(!r||r[1]===null||r[1]==="")return;
    whs[strVal(r[2])]=r[13];
    whsList.push({code:strVal(r[2]),pn:strVal(r[3]),name:strVal(r[4]),desc:strVal(r[5]),
      type:strVal(r[6]),mfr:strVal(r[7]),cls:strVal(r[8]),loc:strVal(r[9]),
      inQty:numOr(r[10],0),issued:numOr(r[11],0),outQty:numOr(r[12],0),soh:numOr(r[13],0)});
  });
  // 14V: join (IR, Stock Code), match pertama menang — kolom dicari dari
  // nama header, dan BARIS header dicari dinamis (bukan indeks tetap),
  // karena posisi baris header bisa berubah antar file.
  const h14=findHeaderRow(wb,"14V",["PO NO","IR/PR NO"],4);
  const V=headerMap(wb,"14V",h14);
  const v14={};
  sheetRows(wb,"14V",h14).forEach(r=>{
    if(!r||r[V["NO"]]===null||r[V["NO"]]==="")return;
    const k=strVal(r[V["IR/PR NO"]])+"|"+strVal(r[V["STOCK CODE"]]);
    if(!(k in v14))v14[k]=r;
  });
  // MASTER DATA — kolom dicari dari nama header, baris header dicari dinamis.
  const hM=findHeaderRow(wb,"MASTER DATA",["IR","STOCK CODE"],3);
  const M=headerMap(wb,"MASTER DATA",hM);
  const master=sheetRows(wb,"MASTER DATA",hM).filter(r=>r&&r[M["NO"]]!==null&&r[M["NO"]]!=="");
  function autoStatus(l){
    if(l.ro==="CANCELLED")return["Cancelled","Auto: RO CANCELLED"];
    const hasPo=l.po!=="";
    let done=false,reason="";
    if(hasPo&&l.poOrderQty!==null&&l.poOrderQty>0&&l.poReceivedQty!==null&&l.poReceivedQty>=l.poOrderQty){
      done=true;reason="Auto: PO "+l.po+" Received "+fmtInt(l.poReceivedQty)+"/"+fmtInt(l.poOrderQty);
    }else if(hasPo&&l.poOutstandingQty!==null&&l.poOutstandingQty===0&&l.poOrderQty){
      done=true;reason="Auto: PO "+l.po+" Outstanding 0";
    }else if(l.class==="ACTIVE"&&l.ro==="STORES"&&l.soh!==null&&l.qty!==null&&l.soh>=l.qty){
      done=true;reason="Auto: ACTIVE STORES SOH WHS "+fmtInt(l.soh)+" >= Qty "+fmtInt(l.qty);
    }
    if(done){
      if(l.exec==="YES"||l.exec==="YESS")return["Executed",reason+" • Executed"];
      return["Done Supply",reason];
    }
    if(hasPo&&l.poOrderQty!==null&&l.poReceivedQty!==null&&l.poReceivedQty>0&&l.poReceivedQty<l.poOrderQty)
      return["Partial Received","Auto: PO "+l.po+" Received "+fmtInt(l.poReceivedQty)+"/"+fmtInt(l.poOrderQty)];
    if(hasPo){
      if(l.poOrderQty===null)return["Waiting Supply","Auto: PO "+l.po+" (received belum terdata di 14V)"];
      return["Waiting Supply","Auto: PO "+l.po+" Received "+fmtInt(l.poReceivedQty||0)+"/"+fmtInt(l.poOrderQty)];
    }
    return["Waiting RO","Auto: belum ada PO"];
  }
  const lines=master.map(r=>{
    const ir=strVal(r[M["IR"]]),stock=strVal(r[M["STOCK CODE"]]);
    const m=v14[ir+"|"+stock];
    let soh=whs[stock];
    if(soh===undefined||soh===null||soh==="")soh=r[M["ACT WHS"]];
    if(soh===undefined||soh===null||soh==="")soh=r[M["SOH"]];
    soh=numOr(soh,0);
    let po,ro,poOrder=null,poRecv=null,poOut=null,supplier,eta="",etaLabel="";
    if(m){
      po=strVal(m[V["PO NO"]]);ro=strVal(m[V["RO STATUS"]]);
      poOrder=numOr(m[V["PO ORDER QTY"]],null);poRecv=numOr(m[V["PO RECEIVED QTY"]],null);poOut=numOr(m[V["PO OUTSTANDING QTY"]],null);
      supplier=strVal(m[V["SUPPLIER NAME"]])||strVal(m[V["SUPPLIER"]])||strVal(r[M["SUPPLIER"]]);
      const etaRaw=m[V["PO ETA"]];
      if(etaRaw!==null&&etaRaw!==undefined&&etaRaw!==""){eta=excelDateToISO(etaRaw);etaLabel="ETA";}
      if(!eta){eta=excelDateToISO(m[V["PO PROMISE DATE"]]);etaLabel=eta?"Promise":"";}
    }else{
      po=strVal(r[M["PO"]]);ro=strVal(r[M["RO STATUS"]]);
      supplier=strVal(r[M["SUPPLIER"]]);
    }
    if(po==="0")po="";
    if(ro==="0")ro="";
    const cls=strVal(r[M["CLASS ITEM"]]).startsWith("ROTABLE")?"ROTABLE":strVal(r[M["CLASS ITEM"]]);
    const l={no:r[M["NO"]],date:excelDateToISO(r[M["INP DATE"]]),unit:strVal(r[M["UNIT"]]),model:strVal(r[M["MODEL"]]),brand:strVal(r[M["BRAND"]]),
      wo:strVal(r[M["WO"]]),ir:ir,desc:strVal(r[M["DESC"]]),exec:strVal(r[M["EXECUTION YES/NO"]]),mat:strVal(r[M["MATERIAL/NON MATERIAL"]]),
      pn:strVal(r[M["PN"]]),qty:numOr(r[M["QTY"]],0),stock:stock,pnDesc:strVal(r[M["PN DESC"]]),
      price:numOr(r[M["PRICE"]],0),actPrice:numOr(r[M["ACT PRICE"]],0),class:cls,
      soh:soh,ro:ro,po:po,poOrderQty:poOrder,poReceivedQty:poRecv,poOutstandingQty:poOut,
      etaDate:eta,etaLabel:etaLabel,supplier:supplier,week:strVal(r[M["WEEK"]]),status:"",autoReason:""};
    const st=autoStatus(l);
    l.status=st[0];l.autoReason=st[1];
    if(!ir){l.status="No Status";l.autoReason="Auto: belum ada IR";}
    return l;
  });
  // Kelompokkan jadi order
  const groups={};const orderKeys=[];
  lines.forEach(l=>{
    const key=l.ir?l.ir:("FND:"+l.unit+"|"+l.desc+"|"+l.date);
    if(!groups[key]){groups[key]=[];orderKeys.push(key);}
    groups[key].push(l);
  });
  const RANK={"Waiting RO":0,"Waiting Supply":1,"Partial Received":2,"Done Supply":3,"Executed":3};
  function orderStatus(ls){
    const sts=ls.map(l=>l.status);
    if(sts.every(s=>s==="No Status"))return"No Status";
    if(sts.every(s=>s==="Cancelled"))return"Cancelled";
    if(sts.every(s=>s==="Done Supply"||s==="Executed"))return"Done Supply";
    if(sts.some(s=>s==="Done Supply"||s==="Executed"))return"Sebagian Done";
    return sts.slice().sort((a,b)=>(RANK[a]??0)-(RANK[b]??0))[0];
  }
  const orders=orderKeys.map(key=>{
    const ls=groups[key],f=ls[0];
    const done=ls.filter(l=>l.status==="Done Supply"||l.status==="Executed").length;
    const pos=[];ls.forEach(l=>{if(l.po&&pos.indexOf(l.po)<0)pos.push(l.po);});
    const poOrder=ls.reduce((a,l)=>a+(l.poOrderQty||0),0);
    const poRecv=ls.reduce((a,l)=>a+(l.poReceivedQty||0),0);
    let poState="none";
    if(pos.length){poState=(poRecv>=poOrder&&poOrder>0)?"done":(poRecv>0?"partial":"waiting");}
    let etaDate="",etaLabel="";
    for(const l of ls){if(l.etaDate){etaDate=l.etaDate;etaLabel=l.etaLabel;break;}}
    const sup=ls.map(l=>l.supplier).find(s=>s&&s!=="0")||"";
    return{ir:f.ir,wo:f.wo,unit:f.unit,model:f.model,brand:f.brand,desc:f.desc,date:f.date,week:f.week,
      lines:ls,totalLines:ls.length,done:done,progress:ls.length?pyRound(done/ls.length*100):0,
      status:orderStatus(ls),exec:ls.some(l=>l.exec==="YES"||l.exec==="YESS")?"YES":"",
      po:pos.length?pos[0]:"",pos:pos,etaDate:etaDate,etaLabel:etaLabel,supplier:sup,
      totalPrice:ls.reduce((a,l)=>a+(l.actPrice||0),0),
      poOrderQty:poOrder,poReceivedQty:poRecv,poState:poState,key:key};
  });
  // Temuan: WO distinct per minggu (kolom Week MASTER) dan per bulan (Inp Date)
  const woByWeek={},woByMonth={},weekMonth={};
  master.forEach(r=>{
    const wo=strVal(r[M["WO"]]);if(!wo)return;
    const wk=strVal(r[M["WEEK"]]),mo=excelDateToISO(r[M["INP DATE"]]).slice(0,7);
    if(wk){(woByWeek[wk]=woByWeek[wk]||new Set()).add(wo);
      if(mo){weekMonth[wk]=weekMonth[wk]||{};weekMonth[wk][mo]=(weekMonth[wk][mo]||0)+1;}}
    if(mo)(woByMonth[mo]=woByMonth[mo]||new Set()).add(wo);
  });
  const weeks=Object.keys(woByWeek).sort((a,b)=>Number(a)-Number(b)).map(w=>{
    let mk="";let best=0;
    Object.entries(weekMonth[w]||{}).forEach(([m,n])=>{if(n>best){best=n;mk=m;}});
    return{week:Number(w),findings:woByWeek[w].size,target:meta.targetWeekly,month:mk};
  });
  const months=Object.keys(woByMonth).sort().map(m=>{
    const y=Number(m.slice(0,4)),mo=Number(m.slice(5,7));
    return{key:m,label:ID_MONTHS[mo-1]+" "+y,findings:woByMonth[m].size,target:meta.targetMonthly};
  });
  const maxDate=lines.map(l=>l.date).filter(Boolean).sort().pop()||"";
  meta.snapshot=maxDate;
  meta.rows=lines.length;meta.orders=orders.length;
  meta.irOrders=orders.filter(o=>o.ir).length;
  meta.unassignedGroups=orders.filter(o=>!o.ir).length;
  meta.generated=new Date().toISOString().slice(0,10);
  if(!meta.totalFinding)meta.totalFinding=new Set(master.map(r=>strVal(r[8])).filter(Boolean)).size;
  if(!meta.totalIR)meta.totalIR=meta.irOrders;
  return{meta:meta,months:months,weeks:weeks,orders:orders,whs:whsList};
}

/* ---------- Bagian C: live sync + upload (dipertahankan) ---------- */
/* --- Live sync + upload panel --- */
function postToScript(body){
  return fetch(CFG.APPS_SCRIPT_URL,{
    method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},
    body:JSON.stringify(body)
  }).then(r=>r.json());
}
const _sleep=ms=>new Promise(res=>setTimeout(res,ms));
async function fetchLiveOnce(){
  const r=await fetch(CFG.APPS_SCRIPT_URL+"?action=get",{cache:"no-store"});
  const live=await r.json();
  return (live&&live.ok&&live.data&&Array.isArray(live.data.orders))?live.data:null;
}
async function fetchLive(){
  if(!CFG.APPS_SCRIPT_URL)return false;
  // Payload live besar (MB-an) — koneksi HP gampang putus di tengah,
  // jadi coba sampai 3x sebelum nyerah ke snapshot data.json.
  for(let attempt=0;attempt<3;attempt++){
    try{
      const liveData=await fetchLiveOnce();
      if(liveData){
        DATA=liveData;
        liveOk=true;syncAt=new Date().toISOString();
        liveNote="Live sync aktif: data dibaca dari Google Sheet.";
        rerenderAll();refreshUploadPanel();
        return true;
      }
      liveOk=false;
      liveNote="Apps Script merespons tapi data live tidak tersedia — menampilkan snapshot data.json.";
      refreshUploadPanel();
      return false;
    }catch(e){
      if(attempt<2)await _sleep(1500*(attempt+1));
    }
  }
  liveOk=false;
  liveNote="Live sync belum aktif / Apps Script tidak merespons — menampilkan snapshot data.json.";
  refreshUploadPanel();
  return false;
}
async function checkUploadLanded(sentAt,orders,lines){
  // Dipakai kalau koneksi putus pas nunggu respons upload: server menyimpan
  // uploadedAt dari client apa adanya, jadi cocokkan itu dengan data live
  // (fallback: jumlah order/baris sama persis). GET-nya berat, coba 3x.
  for(let attempt=0;attempt<3;attempt++){
    try{
      const liveData=await fetchLiveOnce();
      const m=liveData&&liveData.meta?liveData.meta:{};
      if(m.uploadedAt===sentAt)return m;
      if(m.orders===orders&&m.rows===lines)return m;
      return null; // server merespons, tapi datanya bukan upload barusan
    }catch(e){
      if(attempt<2)await _sleep(2000*(attempt+1));
    }
  }
  return null;
}
function refreshUploadPanel(){
  const st=$("#uploadStatus"),lock=$("#uploadLock"),form=$("#uploadForm"),metaEl=$("#uploadMeta"),ub=$("#unlockUploadBtn");
  if(!st)return;
  if(!CFG.APPS_SCRIPT_URL){
    st.textContent="⚠️ Upload publik belum aktif — Apps Script belum dipasang. Situs menampilkan snapshot data.json. (Isi APPS_SCRIPT_URL di config.js setelah deploy Apps Script.)";
    if(ub)ub.disabled=true;
    if(lock)lock.hidden=false;
    if(form)form.hidden=true;
  }else if(!uploadUnlocked){
    st.textContent=liveNote?liveNote+" ":""+"🔒 Terkunci — masukkan PIN untuk membuka upload. PIN sama dengan update Shutdown.";
    if(ub)ub.disabled=false;
    if(lock)lock.hidden=false;
    if(form)form.hidden=true;
  }else{
    st.textContent="🔓 Upload terbuka — pilih file Excel terbaru lalu tekan Upload Excel Terbaru.";
    if(lock)lock.hidden=true;
    if(form)form.hidden=false;
  }
  if(metaEl){
    const m=DATA&&DATA.meta?DATA.meta:{};
    metaEl.textContent=(m.filename||m.uploadedAt)?("Data live terakhir: "+(m.filename||"")+" • "+(m.uploadedAt||"")):"";
  }
}
function unlockUpload(){
  const msg=$("#uploadMsg");
  if(!CFG.APPS_SCRIPT_URL){
    if(msg)msg.textContent="Upload publik belum aktif — Apps Script belum dipasang.";
    return;
  }
  const pin=($("#uploadPin").value||"").trim();
  if(!pin){if(msg)msg.textContent="Masukkan PIN dulu.";return;}
  sessionPin=pin;uploadUnlocked=true;
  $("#uploadPin").value="";
  refreshUploadPanel();
  if(msg)msg.textContent="PIN dimasukkan — PIN akan dicek server saat upload. Pilih file Excel lalu tekan Upload Excel Terbaru.";
}
function lockUpload(){
  sessionPin="";uploadUnlocked=false;
  refreshUploadPanel();
  const msg=$("#uploadMsg");if(msg)msg.textContent="Panel dikunci lagi.";
}
let _xlsxPromise=null;
function loadSheetJS(){
  if(window.XLSX)return Promise.resolve(window.XLSX);
  if(_xlsxPromise)return _xlsxPromise;
  _xlsxPromise=new Promise((resolve,reject)=>{
    const s=document.createElement("script");
    s.src="https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
    s.onload=()=>window.XLSX?resolve(window.XLSX):reject(new Error("SheetJS gagal dimuat"));
    s.onerror=()=>reject(new Error("Gagal memuat SheetJS dari CDN — cek koneksi internet"));
    document.head.appendChild(s);
  });
  return _xlsxPromise;
}
async function uploadExcel(){
  const msg=$("#uploadMsg");
  const setMsg=t=>{if(msg)msg.textContent=t;};
  if(!CFG.APPS_SCRIPT_URL){setMsg("Upload publik belum aktif — Apps Script belum dipasang.");return;}
  if(!uploadUnlocked){setMsg("Buka kunci dulu dengan PIN.");return;}
  const fileEl=$("#excelFile");
  const file=fileEl&&fileEl.files?fileEl.files[0]:null;
  if(!file){setMsg("Pilih file Excel dulu.");return;}
  setMsg("Memuat SheetJS…");
  let XLSX;
  try{XLSX=await loadSheetJS();}
  catch(e){setMsg(e.message);return;}
  setMsg("Membaca dan mem-parse "+file.name+"… (file besar bisa makan waktu ~10 detik)");
  let data;
  try{
    const buf=await file.arrayBuffer();
    const wb=XLSX.read(buf,{type:"array",cellDates:true});
    data=parseInspectionWorkbook(XLSX,wb,file.name);
  }catch(e){setMsg("Gagal mem-parse Excel: "+e.message);return;}
  const lineCount=data.orders.reduce((a,o)=>a+o.lines.length,0);
  if(!data.orders.length||!lineCount){setMsg("File tidak berisi data order — cek sheet MASTER DATA / 14V / WHS.");return;}
  const sentAt=new Date().toISOString();
  setMsg("Mengunggah ke Google Sheet: "+data.orders.length+" order, "+lineCount.toLocaleString("id-ID")+" baris…");
  let out;
  try{
    out=await postToScript({action:"uploadData",pin:sessionPin,filename:file.name,
      uploadedAt:sentAt,data:data});
  }catch(e){
    // Koneksi putus pas nunggu respons — upload-nya bisa jadi SUDAH kesimpan
    // di server (payload besar, respons lambat). Cek dulu sebelum bilang gagal.
    setMsg("Koneksi putus pas nunggu respons server — lagi ngecek apakah upload-nya sebenarnya kesimpan…");
    const landed=await checkUploadLanded(sentAt,data.orders.length,lineCount);
    if(landed){
      data.meta.filename=file.name;
      data.meta.uploadedAt=landed.uploadedAt||sentAt;
      DATA=data;
      rerenderAll();
      setMsg("✅ Upload sebenarnya kesimpan: "+data.orders.length+" order, "+lineCount.toLocaleString("id-ID")+" baris dari "+file.name+" (koneksi sempat putus pas nunggu respons, tapi data masuk).");
      await fetchLive();
      if(fileEl)fileEl.value="";
      return;
    }
    setMsg("Gagal menghubungi Apps Script: "+e.message+" — data belum kesimpan, cek koneksi lalu upload lagi.");
    return;
  }
  if(!out||!out.ok){
    if(out&&/PIN salah/i.test(out.error||"")){lockUpload();setMsg("PIN salah — upload ditolak, tidak ada data yang berubah. Masukkan PIN yang benar lalu coba lagi.");}
    else setMsg("Upload gagal: "+((out&&out.error)||"Apps Script tidak merespons"));
    return;
  }
  data.meta.filename=file.name;
  data.meta.uploadedAt=out.uploadedAt||new Date().toISOString();
  DATA=data;
  rerenderAll();
  setMsg("✅ Upload berhasil: "+out.orders+" order, "+(out.lines||lineCount).toLocaleString("id-ID")+" baris dari "+file.name+" tersimpan di Google Sheet.");
  await fetchLive();
  if(fileEl)fileEl.value="";
}
/* --- end Excel parsing + upload --- */
/* ---------- Bagian D: router + renderer halaman ---------- */
const ROUTES = {
  dashboard: { title: "Dashboard", crumb: "Overview / Dashboard" },
  achievement: { title: "Inspection Achievement", crumb: "Overview / Inspection Achievement" },
  pipeline: { title: "Order Pipeline", crumb: "Overview / Order Pipeline" },
  procurement: { title: "Procurement & PO", crumb: "Overview / Procurement & PO" },
  units: { title: "Unit Monitoring", crumb: "Overview / Unit Monitoring" },
  master: { title: "Master Data", crumb: "Data Management / Master Data" },
  warehouse: { title: "Warehouse Stock", crumb: "Data Management / Warehouse Stock" },
  update: { title: "Data Update", crumb: "Data Management / Data Update" },
  theme: { title: "Theme Settings", crumb: "System / Theme Settings" }
};
let currentPage = "dashboard";
let etaTab = "upcoming";
let achMonth = null;
function currentRoute() {
  const h = (location.hash || "").replace(/^#\/?/, "");
  const [path, qs] = h.split("?");
  const route = ROUTES[path] ? path : "dashboard";
  return { route, params: new URLSearchParams(qs || "") };
}
function goMaster(params) {
  location.hash = "#/master?" + new URLSearchParams(params || {}).toString();
}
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
  if (route === "dashboard") renderDashboard();
  else if (route === "achievement") renderAchievement();
  else if (route === "pipeline") renderPipeline();
  else if (route === "procurement") renderProcurement();
  else if (route === "units") renderUnits();
  else if (route === "master") { applyMasterParams(params); renderMaster(); }
  else if (route === "warehouse") renderWarehouseMeta();
  else if (route === "update") { renderDsInfo(); refreshUploadPanel(); }
  else if (route === "theme") applyTheme(getTheme());
  resizeCharts();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", renderCurrent);

function updateSyncUI() {
  const dot = $("#syncDot"), txt = $("#syncText"), lu = $("#lastUpdate"), mini = $("#syncMini");
  const m = DATA && DATA.meta ? DATA.meta : {};
  const when = m.uploadedAt || m.snapshot || "";
  const label = when.length > 10 ? when.slice(0, 10) : when;
  if (liveOk) {
    if (dot) dot.className = "sync-dot live";
    if (txt) txt.textContent = "Live: Google Sheet";
  } else {
    if (dot) dot.className = "sync-dot snap";
    if (txt) txt.textContent = "Snapshot: data.json";
  }
  if (lu) lu.textContent = "Update terakhir: " + (m.filename ? m.filename + " • " : "") + fmtDate(label) + (syncAt ? " • sync " + fmtDateTime(syncAt) : "");
  if (mini) mini.textContent = (liveOk ? "Live sync aktif" : "Snapshot lokal") + " • " + fmtNum(m.rows || 0) + " baris • " + fmtNum(m.orders || 0) + " order";
}
function rerenderAll() {
  updateSyncUI();
  refreshUploadPanel();
  renderCurrent();
}
async function loadData() {
  try {
    const res = await fetch("data.json", { cache: "no-store" });
    DATA = await res.json();
  } catch (e) {
    $("#content").innerHTML = `<div class="empty">Gagal memuat data.json: ${esc(e.message)}</div>`;
    return;
  }
  initShell();
  renderCurrent();
  await fetchLive();
}

/* ---------- Dashboard ---------- */
function kpiCard(label, value, sub, delta, deltaCls, onClick, title) {
  return `<button class="kpi" type="button" data-kpi="${esc(label)}" title="${esc(title || "")}">
    <div class="l">${esc(label)}</div><div class="v">${value}</div><div class="s">${sub}</div>
    ${delta ? `<div class="delta ${deltaCls || ""}">${delta}</div>` : ""}</button>`;
}
function renderDashboard() {
  const os = orders(), lines = allLines();
  const done = lines.filter(lineIsDone).length;
  const comp = lines.length ? Math.round(done / lines.length * 100) : 0;
  const belumPO = os.filter(o => !o.po).length;
  const out = totalOutstanding(), tot = totalValue();
  const irCount = os.filter(o => o.ir).length;
  const findings = (DATA.meta && DATA.meta.totalFinding) || new Set(lines.filter(l => l.wo).map(l => l.wo)).size;
  const el = $("#kpiGrid");
  el.innerHTML =
    kpiCard("Total Order", fmtNum(os.length), "order (termasuk tanpa IR)", "", "", "all", "Semua order, termasuk 209 grup tanpa IR.") +
    kpiCard("Total IR", fmtNum(irCount), "IR valid (distinct)", "", "", "ir", "Order yang punya nomor IR.") +
    kpiCard("Total Findings", fmtNum(findings), "WO distinct", "", "", "findings", "Jumlah WO berbeda (temuan). Satu WO bisa punya banyak baris part.") +
    kpiCard("% Completion", comp + "%", fmtNum(done) + " / " + fmtNum(lines.length) + " baris Done", "", "", "done", "Baris Done Supply/Executed dibagi total baris part.") +
    kpiCard("Order Belum PO", fmtNum(belumPO), "order tanpa PO", "", "", "belumPO", "Order yang belum punya nomor PO (PO kosong atau '0').") +
    kpiCard("Outstanding Value", fmtM(out), "dari total " + fmtM(tot), "", "", "outstanding", "Sisa nilai order yang belum Done Supply.");
  el.querySelectorAll(".kpi").forEach(b => b.addEventListener("click", () => {
    const k = b.dataset.kpi;
    if (k === "Total Order") goMaster({});
    else if (k === "Total IR") goMaster({ ir: "1" });
    else if (k === "Total Findings") goMaster({ distinctWO: "1" });
    else if (k === "% Completion") goMaster({ done: "1" });
    else if (k === "Order Belum PO") goMaster({ po: "belum" });
    else if (k === "Outstanding Value") goMaster({ outstanding: "1" });
  }));
  // Pipeline chart (stacked horizontal) + cards
  const counts = statusCounts();
  const total = os.length || 1;
  const series = STAGES.map(s => ({ name: s.k, type: "bar", stack: "total", barWidth: 26, itemStyle: { color: s.color }, data: [counts[s.k] || 0] }));
  renderChart("chPipeDash", {
    grid: { left: 8, right: 8, top: 8, bottom: 8, containLabel: false },
    xAxis: { type: "value", show: false, max: total },
    yAxis: { type: "category", data: ["Order"], axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false } },
    tooltip: { trigger: "item", formatter: p => `${p.seriesName}: ${fmtNum(p.value)} order (${pct(p.value, total)}%)` },
    legend: { bottom: 0 },
    series
  });
  $("#pipeNote").textContent = fmtNum(total) + " order • klik status di bawah untuk filter";
  renderPipeCards($("#pipeCardsDash"), counts, total);
  // Brand top 5
  const brands = brandStats().slice(0, 5);
  const maxB = brands.length ? brands[0].lines : 1;
  $("#brandTop").innerHTML = brands.map(b => `<div class="brand-row"><div class="brand-name"><a href="#/master?brand=${encodeURIComponent(b.brand)}" style="color:var(--text)">${esc(b.brand)}</a></div><div class="progress brand-bar"><i style="width:${Math.round(b.lines / maxB * 100)}%"></i></div><div class="brand-num"><b>${fmtNum(b.lines)}</b> baris • ${fmtNum(b.orders.size)} order • ${pct(b.done, b.lines)}% Done • outstanding ${fmtM(b.outstanding)}</div></div>`).join("") || `<div class="note">Belum ada data brand.</div>`;
  // Material donut
  const ms = matStats();
  renderChart("chMatDash", {
    tooltip: { trigger: "item", formatter: p => `${p.name}: ${fmtNum(p.value)} baris (${p.percent}%)` },
    legend: { bottom: 0, icon: "circle", itemWidth: 8, itemHeight: 8, itemGap: 10, textStyle: { fontSize: 10 } },
    series: [{
      type: "pie", radius: ["50%", "70%"], center: ["50%", "46%"], avoidLabelOverlap: true,
      label: { color: "#fff", fontSize: 11, position: "inside", formatter: "{d}%" },
      itemStyle: { borderColor: cssVar("--card"), borderWidth: 2 },
      data: [
        { value: ms.mat, name: "Material", itemStyle: { color: "#38BDF8" } },
        { value: ms.non, name: "Non Material", itemStyle: { color: "#F59E0B" } },
        { value: ms.other, name: "Tanpa label", itemStyle: { color: "#64748B" } }
      ]
    }]
  });
  $("#matNoteDash").innerHTML = `Material <b>${fmtNum(ms.mat)}</b> • Non Material <b>${fmtNum(ms.non)}</b> • Tanpa label <b>${fmtNum(ms.other)}</b> (termasuk 1 baris #REF!). Klik segmen donut untuk filter Master Data.`;
  // Daily trend (small)
  const ds = dailySeries();
  const recent = ds.days.slice(-14);
  renderChart("chDailyDash", {
    grid: { left: 34, right: 10, top: 14, bottom: 24 },
    xAxis: { type: "category", data: recent.map(d => d.date.slice(5)), axisLabel: { fontSize: 10 } },
    yAxis: { type: "value", axisLabel: { fontSize: 10 } },
    tooltip: { trigger: "axis", formatter: ps => `${ps[0].axisValue}<br/>Temuan: <b>${ps[0].value}</b> (target harian 13)` },
    series: [{
      name: "Temuan", type: "line", smooth: true, areaStyle: { opacity: .12, color: "#F59E0B" },
      lineStyle: { color: "#F59E0B" }, itemStyle: { color: "#F59E0B" }, data: recent.map(d => d.n),
      label: { show: true, position: "top", color: cssVar("--text"), fontSize: 10 }, labelLayout: { hideOverlap: true },
      markLine: { silent: true, symbol: "none", lineStyle: { color: "#22C55E", type: "dashed" }, label: { color: "#22C55E", fontSize: 10, position: "insideStartTop", formatter: "target 13" }, data: [{ yAxis: 13 }] }
    }]
  });
  const lastD = ds.last;
  $("#dailyNote").textContent = lastD ? `Terakhir ${fmtDate(lastD.date)}: ${lastD.n} temuan (target 13)` : "";
  // Top 10 units
  const top = topUnits(10);
  const maxU = top.length ? top[0].n : 1;
  $("#topUnits").innerHTML = top.map((t, i) => `<div class="brand-row"><div class="brand-name">${i + 1}. ${esc(t.unit)}</div><div class="progress brand-bar"><i style="width:${Math.round(t.n / maxU * 100)}%"></i></div><div class="brand-num"><b>${t.n}</b> temuan</div></div>`).join("") || `<div class="note">Belum ada data temuan.</div>`;
  const sd = $("#snapDateDash"); if (sd) sd.textContent = fmtDate(snapshotDate());
  // Donut click -> master filter (material)
  const mc = _charts["chMatDash"];
  if (mc) mc.off("click"), mc.on("click", p => {
    if (p.name === "Material") goMaster({ mat: "Material" });
    else if (p.name === "Non Material") goMaster({ mat: "Non Material" });
    else goMaster({ mat: "tanpa" });
  });
}
function renderPipeCards(container, counts, total) {
  if (!container) return;
  container.innerHTML = STAGES.map(s => {
    const n = counts[s.k] || 0;
    return `<button class="pipe-card" type="button" data-status="${esc(s.k)}" title="${esc(s.tip)}">
      <div class="n" style="color:${s.color}">${fmtNum(n)}</div>
      <div class="t">${esc(s.k)}</div><div class="p">${pct(n, total)}%</div></button>`;
  }).join("");
  container.querySelectorAll(".pipe-card").forEach(b => b.addEventListener("click", () => goMaster({ status: b.dataset.status })));
}

/* ---------- Pipeline page ---------- */
function renderPipeline() {
  const os = orders(), counts = statusCounts(), total = os.length || 1;
  $("#pipeTotal").textContent = fmtNum(total) + " order";
  const series = STAGES.map(s => ({ name: s.k, type: "bar", stack: "total", barWidth: 30, itemStyle: { color: s.color }, data: [counts[s.k] || 0] }));
  renderChart("chPipeFull", {
    grid: { left: 8, right: 8, top: 8, bottom: 8 },
    xAxis: { type: "value", show: false, max: total },
    yAxis: { type: "category", data: ["Order"], axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false } },
    tooltip: { trigger: "item", formatter: p => `${p.seriesName}: ${fmtNum(p.value)} order (${pct(p.value, total)}%)` },
    legend: { bottom: 0 },
    series
  });
  renderPipeCards($("#pipeCardsFull"), counts, total);
  const lines = allLines(), lc = lineStatusCounts();
  const done = lines.filter(lineIsDone).length;
  $("#pipeProgress").innerHTML = STAGES.map(s => {
    const n = lc[s.k] || 0;
    const extra = s.k === "Done Supply" ? ` • termasuk Executed ${fmtNum(lc["Executed"] || 0)} baris` : "";
    return `<div class="ach-row"><div><span class="dot" style="background:${s.color}"></span><b>${esc(s.k)}</b><span class="note"> — ${fmtNum(n)} baris part${extra}</span></div><div class="pct">${pct(n, lines.length)}%</div></div>`;
  }).join("") + `<div class="ach-row"><div><b>Total baris part</b></div><div class="pct">${fmtNum(lines.length)} baris • ${fmtNum(done)} Done (${pct(done, lines.length)}%)</div></div>`;
  const pc = _charts["chPipeFull"];
  if (pc) pc.off("click"), pc.on("click", p => goMaster({ status: p.seriesName }));
}

/* ---------- Achievement page ---------- */
function renderAchievement() {
  const m = DATA.meta || {};
  const months = DATA.months || [];
  if (!achMonth || !months.some(x => x.key === achMonth)) achMonth = months.length ? months[months.length - 1].key : null;
  const sel = $("#monthSel");
  sel.innerHTML = months.map(x => `<option value="${x.key}" ${x.key === achMonth ? "selected" : ""}>${esc(x.label)}</option>`).join("");
  sel.onchange = () => { achMonth = sel.value; renderAchievement(); };
  const targetM = m.targetMonthly || 400;
  renderChart("chMonth", {
    grid: { left: 40, right: 16, top: 30, bottom: 30 },
    xAxis: { type: "category", data: months.map(x => x.label) },
    yAxis: { type: "value" },
    tooltip: { trigger: "axis", formatter: ps => `${ps[0].axisValue}<br/>Aktual: <b>${fmtNum(ps[0].value)}</b><br/>Target: <b>${fmtNum(targetM)}</b><br/>Pencapaian: <b>${pct(ps[0].value, targetM)}%</b>` },
    legend: { top: 0 },
    series: [
      { name: "Aktual (WO distinct)", type: "bar", barWidth: 22, itemStyle: { color: "#38BDF8" }, data: months.map(x => x.findings), label: { show: true, position: "top", color: cssVar("--text"), fontSize: 11, fontWeight: 700 } },
      { name: "Target", type: "bar", barWidth: 22, itemStyle: { color: "#64748B" }, data: months.map(() => targetM), label: { show: true, position: "top", color: cssVar("--text"), fontSize: 11, fontWeight: 700 } }
    ]
  });
  const cur = months.find(x => x.key === achMonth);
  const totalAll = months.reduce((a, x) => a + x.findings, 0);
  $("#monthSummary").innerHTML = cur ? `
    <div class="ach-stat"><div class="l">${esc(cur.label)} — Aktual</div><div class="v">${fmtNum(cur.findings)}</div></div>
    <div class="ach-stat"><div class="l">Target Bulanan</div><div class="v">${fmtNum(targetM)}</div></div>
    <div class="ach-stat"><div class="l">Pencapaian</div><div class="v">${pct(cur.findings, targetM)}%</div></div>
    <div class="ach-stat"><div class="l">Sisa Target</div><div class="v">${fmtNum(Math.max(0, targetM - cur.findings))}</div></div>
    <div class="ach-stat" style="grid-column:span 4"><div class="l">Total temuan ${months.length ? months[0].label.split(" ")[0] + "–" + cur.label : ""} (semua bulan yang ada)</div><div class="v">${fmtNum(totalAll)} <span style="font-size:13px;color:var(--muted)">temuan • label lama "Okt + Nov" salah menjumlah semua bulan; kini label mengikuti bulan yang benar-benar dijumlah.</span></div></div>`
    : `<div class="note">Belum ada data bulanan.</div>`;
  // Weekly
  const weeks = DATA.weeks || [];
  const targetW = m.targetWeekly || 94;
  renderChart("chWeek", {
    grid: { left: 40, right: 16, top: 30, bottom: 30 },
    xAxis: { type: "category", data: weeks.map(w => "W" + w.week) },
    yAxis: { type: "value" },
    tooltip: { trigger: "axis", formatter: ps => `Week ${ps[0].axisValue.slice(1)}<br/>Aktual: <b>${fmtNum(ps[0].value)}</b><br/>Target: <b>${fmtNum(targetW)}</b> (${pct(ps[0].value, targetW)}%)` },
    series: [{
      name: "Temuan", type: "bar", barWidth: 20,
      label: { show: true, position: "top", color: cssVar("--text"), fontSize: 11, fontWeight: 700 },
      data: weeks.map(w => ({ value: w.findings, itemStyle: { color: w.findings >= targetW ? "#22C55E" : "#F59E0B" } })),
      markLine: { silent: true, symbol: "none", lineStyle: { color: "#22C55E", type: "dashed" }, label: { color: "#22C55E", fontSize: 10, position: "insideStartTop", formatter: "target " + targetW }, data: [{ yAxis: targetW }] }
    }]
  });
  // Daily trend + cumulative
  const range = $("#dailyRange").value;
  const ds = dailySeries();
  let days = ds.days;
  if (range !== "all") days = days.slice(-parseInt(range, 10));
  const targetD = m.targetDaily || 13;
  renderChart("chDaily", {
    grid: { left: 40, right: 16, top: 30, bottom: 30 },
    xAxis: { type: "category", data: days.map(d => d.date.slice(5)) },
    yAxis: { type: "value" },
    tooltip: { trigger: "axis", formatter: ps => `${ps[0].axisValue}<br/>Temuan: <b>${ps[0].value}</b> (target harian ${targetD})` },
    legend: { top: 0 },
    series: [{
      name: "Temuan harian", type: "line", smooth: true, areaStyle: { opacity: .1, color: "#F59E0B" },
      lineStyle: { color: "#F59E0B" }, itemStyle: { color: "#F59E0B" }, data: days.map(d => d.n),
      label: { show: true, position: "top", color: cssVar("--text"), fontSize: 10 }, labelLayout: { hideOverlap: true },
      markLine: { silent: true, symbol: "none", lineStyle: { color: "#22C55E", type: "dashed" }, label: { color: "#22C55E", fontSize: 10, position: "insideStartTop", formatter: "target " + targetD }, data: [{ yAxis: targetD }] }
    }]
  });
  let cumA = 0;
  const cumActual = days.map(d => (cumA += d.n));
  const cumTarget = days.map((_, i) => targetD * (i + 1));
  renderChart("chCum", {
    grid: { left: 40, right: 30, top: 30, bottom: 30 },
    xAxis: { type: "category", data: days.map(d => d.date.slice(5)) },
    yAxis: { type: "value" },
    tooltip: { trigger: "axis" },
    legend: { top: 0 },
    series: [
      { name: "Kumulatif aktual", type: "line", smooth: true, lineStyle: { color: "#38BDF8" }, itemStyle: { color: "#38BDF8" }, data: cumActual.map((v, i) => i === cumActual.length - 1 ? { value: v, label: { show: true, position: "top", color: "#38BDF8", fontSize: 11, fontWeight: 700 } } : v) },
      { name: "Kumulatif target", type: "line", smooth: true, lineStyle: { color: "#64748B", type: "dashed" }, itemStyle: { color: "#64748B" }, data: cumTarget.map((v, i) => i === cumTarget.length - 1 ? { value: v, label: { show: true, position: "bottom", color: "#64748B", fontSize: 11, fontWeight: 700 } } : v) }
    ]
  });
  const lastD = ds.last;
  $("#dailyMeta").textContent = lastD ? `Tanggal inspeksi terakhir (Inp Date): ${fmtDate(lastD.date)} — ${lastD.n} temuan. Rentang yang ditampilkan: ${days.length} hari, total ${fmtNum(days.reduce((a, d) => a + d.n, 0))} temuan, target kumulatif ${fmtNum(targetD * days.length)}.` : "Belum ada data harian.";
  const lid = $("#lastInspDate"); if (lid) lid.textContent = lastD ? fmtDate(lastD.date) : "—";
}

/* ---------- Procurement & PO ---------- */
function renderProcurement() {
  const os = orders(), lines = allLines();
  const sudah = os.filter(o => o.po).length, belum = os.length - sudah;
  const selesai = os.filter(o => o.poState === "done").length;
  const sebagian = os.filter(o => o.poState === "partial").length;
  const full = lines.filter(l => l.poOrderQty && l.poReceivedQty >= l.poOrderQty).length;
  const out = totalOutstanding(), tot = totalValue();
  const cov = pct(sudah, os.length);
  $("#poKpis").innerHTML =
    `<div class="kpi" style="cursor:default"><div class="l">Total Order</div><div class="v">${fmtNum(os.length)}</div><div class="s">order</div></div>` +
    `<div class="kpi" style="cursor:default"><div class="l">Sudah PO</div><div class="v">${fmtNum(sudah)}</div><div class="s">order • coverage ${cov}%</div></div>` +
    `<div class="kpi" style="cursor:default"><div class="l">Belum PO</div><div class="v">${fmtNum(belum)}</div><div class="s">order tanpa PO</div></div>` +
    `<div class="kpi" style="cursor:default"><div class="l">PO Selesai</div><div class="v">${fmtNum(selesai)}</div><div class="s">order • Received = Order</div></div>` +
    `<div class="kpi" style="cursor:default"><div class="l">PO Sebagian</div><div class="v">${fmtNum(sebagian)}</div><div class="s">order • Received sebagian</div></div>` +
    `<div class="kpi" style="cursor:default"><div class="l">Baris PO Diterima Penuh</div><div class="v">${fmtNum(full)}</div><div class="s">dari ${fmtNum(lines.filter(l => l.po).length)} baris ber-PO</div></div>`;
  renderChart("chPoDonut", {
    tooltip: { trigger: "item", formatter: p => `${p.name}: ${fmtNum(p.value)} order (${p.percent}%)` },
    legend: { bottom: 0, icon: "circle", itemWidth: 8, itemHeight: 8, itemGap: 10, textStyle: { fontSize: 10 } },
    series: [{
      type: "pie", radius: ["50%", "70%"], center: ["50%", "46%"],
      label: { color: "#fff", fontSize: 11, position: "inside", formatter: "{d}%" },
      itemStyle: { borderColor: cssVar("--card"), borderWidth: 2 },
      data: [
        { value: sudah, name: "Sudah PO", itemStyle: { color: "#22C55E" } },
        { value: belum, name: "Belum PO", itemStyle: { color: "#F59E0B" } }
      ]
    }]
  });
  const byBrand = brandStats().filter(b => b.outstanding > 0).sort((a, b) => b.outstanding - a.outstanding).slice(0, 8);
  renderChart("chOutBrand", {
    grid: { left: 8, right: 70, top: 8, bottom: 8, containLabel: true },
    xAxis: { type: "value", axisLabel: { formatter: v => "Rp " + (v / 1e9).toFixed(1) + " M", fontSize: 10 } },
    yAxis: { type: "category", data: byBrand.map(b => b.brand).reverse(), axisLabel: { fontSize: 11 } },
    tooltip: { trigger: "axis", formatter: ps => `${ps[0].name}<br/>Outstanding: <b>${fmtRp(ps[0].value)}</b>` },
    series: [{ type: "bar", barWidth: 16, itemStyle: { color: "#F59E0B" }, data: byBrand.map(b => Math.round(b.outstanding)).reverse() }]
  });
  const byUnit = unitStats().filter(u => u.outstanding > 0).sort((a, b) => b.outstanding - a.outstanding).slice(0, 10);
  renderChart("chOutUnit", {
    grid: { left: 8, right: 70, top: 8, bottom: 8, containLabel: true },
    xAxis: { type: "value", axisLabel: { formatter: v => "Rp " + (v / 1e9).toFixed(1) + " M", fontSize: 10 } },
    yAxis: { type: "category", data: byUnit.map(u => u.unit).reverse(), axisLabel: { fontSize: 11 } },
    tooltip: { trigger: "axis", formatter: ps => `${ps[0].name}<br/>Outstanding: <b>${fmtRp(ps[0].value)}</b>` },
    series: [{ type: "bar", barWidth: 14, itemStyle: { color: "#38BDF8" }, data: byUnit.map(u => Math.round(u.outstanding)).reverse() }]
  });
  const pc = _charts["chPoDonut"];
  if (pc) pc.off("click"), pc.on("click", p => goMaster({ po: p.name === "Sudah PO" ? "sudah" : "belum" }));
  renderEtaTable();
  const esd = $("#etaSnapDate"); if (esd) esd.textContent = fmtDate(snapshotDate());
}
function renderEtaTable() {
  const snap = snapshotDate();
  const all = etaLines();
  const doneSet = new Set(allLines().filter(lineIsDone).map(l => l.ir + "|" + l.pn));
  let rows = all;
  if (etaTab === "upcoming") rows = all.filter(l => l.etaDate >= snap && !lineIsDone(l));
  else if (etaTab === "overdue") rows = all.filter(l => l.etaDate < snap && !lineIsDone(l));
  const shown = rows.slice(0, 100);
  ["Upcoming", "Overdue", "All"].forEach(t => {
    const b = $("#etaTab" + t);
    if (b) b.classList.toggle("active", etaTab === t.toLowerCase());
  });
  $("#etaTable").innerHTML = `<thead><tr><th>ETA / Promise</th><th>PO</th><th>Part Number</th><th>IR</th><th>Unit</th><th class="num">Qty</th><th class="num">Received</th><th>Status</th><th>Supplier</th></tr></thead>
  <tbody>${shown.map(l => `<tr data-ir="${esc(l.ir)}"><td>${fmtDate(l.etaDate)} <span class="sub">(${esc(l.etaLabel || "ETA")})</span>${l.etaDate < snap && !lineIsDone(l) ? ' <span class="pill st-Cancelled">Overdue</span>' : ""}</td><td>${esc(l.po || "—")}</td><td>${esc(l.pn)}</td><td>${esc(l.ir || "—")}</td><td>${esc(l.unit)}</td><td class="num">${l.qty}</td><td class="num">${l.poReceivedQty ?? "—"}/${l.poOrderQty ?? "—"}</td><td>${pill(l.status)}</td><td>${esc(l.supplier || "—")}</td></tr>`).join("") || `<tr><td colspan="9" class="empty">Tidak ada record ETA pada tab ini.</td></tr>`}</tbody>`;
  $("#etaCount").textContent = `Menampilkan ${fmtNum(shown.length)} dari ${fmtNum(rows.length)} baris (${etaTab === "upcoming" ? "ETA ≥ tanggal snapshot dan belum Done" : etaTab === "overdue" ? "ETA < tanggal snapshot dan belum Done" : "semua baris ber-ETA"}). Total baris ber-ETA: ${fmtNum(all.length)}.`;
  $$("#etaTable tbody tr[data-ir]").forEach(tr => tr.addEventListener("click", () => { const ir = tr.dataset.ir; if (ir) goMaster({ q: ir }); }));
}

/* ---------- Unit Monitoring + drawer ---------- */
let unitSort = "finding", unitQ = "";
function renderUnits() {
  const stats = unitStats();
  const top = topUnits(10);
  renderChart("chTopUnits", {
    grid: { left: 8, right: 40, top: 8, bottom: 8, containLabel: true },
    xAxis: { type: "value" },
    yAxis: { type: "category", data: top.map(t => t.unit).reverse(), axisLabel: { fontSize: 11 } },
    tooltip: { trigger: "axis", formatter: ps => `${ps[0].name}: <b>${ps[0].value}</b> temuan (WO distinct)` },
    series: [{ type: "bar", barWidth: 16, itemStyle: { color: "#F59E0B" }, data: top.map(t => t.n).reverse() }]
  });
  const q = unitQ.trim().toLowerCase();
  let rows = stats.filter(u => !q || u.unit.toLowerCase().includes(q));
  const sorts = {
    finding: (a, b) => b.woCount - a.woCount,
    outstanding: (a, b) => b.outstanding - a.outstanding,
    progressAsc: (a, b) => a.progress - b.progress,
    progressDesc: (a, b) => b.progress - a.progress,
    unit: (a, b) => a.unit.localeCompare(b.unit),
    orders: (a, b) => b.orderCount - a.orderCount
  };
  rows.sort(sorts[unitSort] || sorts.finding);
  $("#unitTable").innerHTML = `<thead><tr><th>Unit</th><th>Brand</th><th class="num">WO distinct</th><th class="num">Order</th><th class="num">IR</th><th class="num">Baris</th><th class="num">Done</th><th class="num">Outstanding</th><th>Progress</th><th class="num">PO Coverage</th><th>ETA Terdekat</th></tr></thead>
  <tbody>${rows.map(u => `<tr data-unit="${esc(u.unit)}">
    <td><b>${esc(u.unit)}</b></td><td>${esc(u.brand || "—")}</td>
    <td class="num">${u.woCount}</td><td class="num">${u.orderCount}</td><td class="num">${u.irCount}</td>
    <td class="num">${u.lines}</td><td class="num">${u.done}</td><td class="num">${fmtM(u.outstanding)}</td>
    <td><div style="display:flex;align-items:center;gap:8px"><div class="mini-bar" style="flex:1"><i style="width:${u.progress}%;background:${u.progress >= 75 ? "var(--green)" : u.progress > 0 ? "var(--accent)" : "var(--red)"}"></i></div><b>${u.progress}%</b></div></td>
    <td class="num">${u.poCoverage}%</td>
    <td>${u.eta ? fmtDate(u.eta.date) + ' <span class="sub">(' + esc(u.eta.label) + " " + esc(u.eta.po) + ")</span>" : "—"}</td></tr>`).join("") || `<tr><td colspan="11" class="empty">Tidak ada unit yang cocok.</td></tr>`}</tbody>`;
  $("#unitCount").textContent = `${fmtNum(rows.length)} unit ditampilkan dari ${fmtNum(stats.length)} unit • klik baris unit untuk detail.`;
  $$("#unitTable tbody tr[data-unit]").forEach(tr => tr.addEventListener("click", () => openUnit(tr.dataset.unit)));
  const ch = _charts["chTopUnits"];
  if (ch) ch.off("click"), ch.on("click", p => openUnit(p.name));
}
function openUnit(unit) {
  const s = unitStats().find(u => u.unit === unit);
  if (!s) return;
  $("#drawerTitle").textContent = "Unit " + unit;
  $("#drawerSub").textContent = `${esc(s.brand || "")} • ${s.woCount} temuan (WO distinct) • ${s.orderCount} order • ${s.irCount} IR • ${s.done}/${s.lines} baris Done (${s.progress}%) • Outstanding ${fmtM(s.outstanding)}`;
  const steps = ["Waiting RO", "Waiting Supply", "Partial Received", "Done Supply"];
  $("#drawerBody").innerHTML = s.orders.map(o => {
    const done = lineDone(o);
    const cur = steps.indexOf(o.status === "Sebagian Done" ? "Partial Received" : o.status);
    const stepIdx = o.status === "Done Supply" ? 3 : o.status === "Sebagian Done" ? 2 : o.status === "Waiting Supply" ? 1 : 0;
    return `<details class="order-block"><summary>
      <span><b>${esc(o.ir ? "IR " + o.ir : "Finding — WO " + (o.wo || "—"))}</b> <span class="note">${esc(o.desc || "")}</span></span>
      ${pill(o.status)}<span class="note">${done}/${o.totalLines} Done • ${o.progress}%</span></summary>
      <div class="lines">
        <div class="info">
          <div class="infochip"><div class="l">WO</div><div class="v">${esc(o.wo || "—")}</div></div>
          <div class="infochip"><div class="l">PO</div><div class="v">${o.po ? esc(o.pos.join(", ")) + " • " + o.poReceivedQty + "/" + o.poOrderQty : "Belum PO • RO: " + esc(roSummary(o))}</div></div>
          <div class="infochip"><div class="l">ETA Terdekat</div><div class="v">${o.etaDate ? fmtDate(o.etaDate) + " (" + esc(o.etaLabel || "ETA") + ")" : "—"}</div></div>
          <div class="infochip"><div class="l">Nilai Part</div><div class="v">${fmtRp(o.totalPrice)}</div></div>
          <div class="infochip"><div class="l">Outstanding</div><div class="v">${fmtRp(orderOutstanding(o))}</div></div>
          <div class="infochip"><div class="l">Supplier</div><div class="v">${esc(o.supplier || "—")}</div></div>
        </div>
        <div class="stepper">${steps.map((st, i) => `<div class="step ${i < stepIdx ? "done" : i === stepIdx ? "on" : ""}">${st}</div>`).join("")}</div>
        ${o.lines.map(l => `<div class="line"><div class="ltop"><span class="pn">${esc(l.pn)}</span>${pill(l.status)}</div>
          <div class="pd">${esc(l.pnDesc || l.desc || "")} • ${esc(l.class || "—")}</div>
          <div class="info">
            <div class="infochip"><div class="l">Qty / Stock Code</div><div class="v">${l.qty} / ${esc(l.stock || "—")}</div></div>
            <div class="infochip"><div class="l">SOH WHS</div><div class="v">${l.soh ?? "—"}</div></div>
            <div class="infochip"><div class="l">PO Received</div><div class="v">${l.po ? (l.poReceivedQty ?? "—") + "/" + (l.poOrderQty ?? "—") : "—"}</div></div>
            <div class="infochip"><div class="l">ETA / Promise</div><div class="v">${l.etaDate ? fmtDate(l.etaDate) + " (" + esc(l.etaLabel || "ETA") + ")" : "—"}</div></div>
            <div class="infochip"><div class="l">RO Status</div><div class="v">${esc(l.ro || "—")}</div></div>
            <div class="infochip"><div class="l">Supplier</div><div class="v">${esc(l.supplier || "—")}</div></div>
          </div>
          <div class="reason">${esc(l.autoReason || "")}</div></div>`).join("")}
      </div></details>`;
  }).join("");
  $("#unitDrawer").classList.add("open");
  $("#drawerScrim").classList.add("open");
}
function closeDrawer() {
  $("#unitDrawer").classList.remove("open");
  $("#drawerScrim").classList.remove("open");
}

/* ---------- Warehouse Stock ---------- */
function renderWarehouseMeta() {
  const n = DATA && DATA.whs ? DATA.whs.length : 0;
  const el = $("#whsCount");
  if (el) el.textContent = n ? `${fmtNum(n)} record WHS dimuat (dari upload terakhir)` : "Data WHS belum dimuat — upload ulang file Excel terbaru.";
}
function checkStock() {
  const box = $("#stockResult"); if (!box) return;
  const q = normPn($("#stockInput").value);
  if (q.length < 2) { box.innerHTML = `<div class="note">Ketik minimal 2 karakter, contoh: HP427</div>`; return; }
  const list = DATA.whs || [];
  if (!list.length) { box.innerHTML = `<div class="note">Data WHS belum ada di data yang dimuat — upload ulang file Excel terbaru supaya stok gudang ikut tersimpan, lalu coba lagi.</div>`; return; }
  const hits = list.filter(w => normPn(w.pn).includes(q) || normPn(w.code).includes(q)).slice(0, 10);
  if (!hits.length) { box.innerHTML = `<div class="note">Kode <b>${esc($("#stockInput").value.trim())}</b> tidak ditemukan di sheet WHS. Coba nomor part / stock code lain.</div>`; return; }
  const lines = allLines();
  box.innerHTML = hits.map(w => {
    const used = lines.filter(l => normPn(l.pn) === normPn(w.pn) || (w.code && l.stock === w.code));
    const need = used.reduce((a, l) => a + (l.qty || 0), 0);
    const done = used.filter(lineIsDone).length;
    const stockOk = w.soh >= need;
    const useText = used.length
      ? `Dipakai di <b>${used.length}</b> baris / <b>${new Set(used.map(l => l.ir)).size}</b> order • total butuh <b>${need}</b> • ${done} baris sudah Done Supply • stok ${stockOk ? "cukup" : "kurang"}. <a href="#/master?q=${encodeURIComponent(w.pn || w.code)}">Lihat di Master Data →</a>`
      : `Tidak dipakai di order manapun di data terakhir.`;
    const stockNote = w.soh === 0 ? `<span class="pill st-Cancelled">Stok 0</span>` : "";
    return `<div class="part-card"><div class="part-head"><div><div class="part-pn">${esc(w.pn || w.code)} ${stockNote}</div><div class="part-desc">${esc(w.name || "")}${w.desc ? " — " + esc(w.desc) : ""}</div></div><span class="soh ${stockOk ? "ok" : "low"}">Total SOH: <b>${w.soh}</b></span></div>
    <div class="note">Stock Code: <b>${esc(w.code || "—")}</b> • ${esc(w.type || "—")} • ${esc(w.mfr || "—")} • ${esc(w.cls || "—")}${w.loc ? " • Lokasi: " + esc(w.loc) : ""}<br>IN ${w.inQty} • ISSUED ${w.issued} • OUT ${w.outQty}</div>
    <div class="note" style="margin-top:6px">${useText}</div></div>`;
  }).join("") + (hits.length === 10 ? `<div class="note">Menampilkan 10 hasil pertama — persempit kata kuncinya kalau terlalu banyak.</div>` : "");
}

/* ---------- Master Data Explorer (read-only) ---------- */
const M_COLS = [
  { key: "date", label: "Inp Date", get: l => l.date || "", fmt: l => fmtDate(l.date) },
  { key: "unit", label: "Unit", get: l => l.unit || "" },
  { key: "model", label: "Model", get: l => l.model || "" },
  { key: "brand", label: "Brand", get: l => l.brand || "" },
  { key: "wo", label: "WO", get: l => l.wo || "" },
  { key: "ir", label: "IR", get: l => l.ir || "" },
  { key: "desc", label: "DESC", get: l => l.desc || "", wrap: true },
  { key: "pn", label: "PN", get: l => l.pn || "" },
  { key: "pnDesc", label: "PN DESC", get: l => l.pnDesc || "", wrap: true },
  { key: "qty", label: "Qty", get: l => l.qty ?? "", num: true },
  { key: "stock", label: "Stock Code", get: l => l.stock || "" },
  { key: "class", label: "Classification", get: l => l.class || "" },
  { key: "soh", label: "SOH WHS", get: l => l.soh ?? "", num: true },
  { key: "ro", label: "RO Status", get: l => l.ro || "" },
  { key: "po", label: "PO", get: l => l.po || "" },
  { key: "poOrder", label: "PO Order Qty", get: l => l.poOrderQty ?? "", num: true },
  { key: "poReceived", label: "PO Received Qty", get: l => l.poReceivedQty ?? "", num: true },
  { key: "poOutstanding", label: "PO Outstanding", get: l => l.poOutstandingQty ?? "", num: true },
  { key: "eta", label: "ETA / Promise", get: l => l.etaDate || "", fmt: l => l.etaDate ? fmtDate(l.etaDate) + " (" + (l.etaLabel || "ETA") + ")" : "—" },
  { key: "supplier", label: "Supplier", get: l => l.supplier || "" },
  { key: "week", label: "Week", get: l => l.week || "" },
  { key: "status", label: "Status", get: l => l.status || "", pill: true },
  { key: "exec", label: "Execution", get: l => l.exec || "" },
  { key: "mat", label: "Material", get: l => l.mat || "" },
  { key: "actPrice", label: "Act Price (Rp)", get: l => l.actPrice ?? 0, num: true, fmt: l => fmtRp(l.actPrice || 0) }
];
const M = {
  q: "", brand: "", unit: "", po: "", status: "", cls: "", mat: "", from: "", to: "",
  ir: false, done: false, distinctWO: false, outstanding: false,
  sortKey: "date", sortDir: 1, page: 1, pageSize: 50, expanded: -1,
  visible: Object.fromEntries(M_COLS.map(c => [c.key, ["date", "unit", "wo", "ir", "desc", "pn", "qty", "stock", "class", "soh", "ro", "po", "poReceived", "poOrder", "eta", "status", "supplier", "week"].includes(c.key)]))
};
let _masterOptsBuilt = false;
function applyMasterParams(params) {
  const set = (id, v) => { const el = $(id); if (el && v !== null) el.value = v; };
  M.q = params.get("q") || ""; M.brand = params.get("brand") || ""; M.unit = params.get("unit") || "";
  M.po = params.get("po") || ""; M.status = params.get("status") || ""; M.cls = params.get("cls") || "";
  M.mat = params.get("mat") || ""; M.from = params.get("from") || ""; M.to = params.get("to") || "";
  M.ir = params.get("ir") === "1"; M.done = params.get("done") === "1";
  M.distinctWO = params.get("distinctWO") === "1"; M.outstanding = params.get("outstanding") === "1";
  M.page = 1; M.expanded = -1;
  set("#mq", M.q); set("#mBrand", M.brand); set("#mUnit", M.unit); set("#mPo", M.po);
  set("#mStatus", M.status); set("#mClass", M.cls); set("#mMat", M.mat);
  set("#mDateFrom", M.from); set("#mDateTo", M.to);
}
function masterRows() {
  const q = M.q.trim().toLowerCase();
  let rows = [];
  orders().forEach(o => o.lines.forEach(l => rows.push({ l, o })));
  if (M.ir) rows = rows.filter(r => r.l.ir);
  if (M.done) rows = rows.filter(r => lineIsDone(r.l));
  if (M.outstanding) rows = rows.filter(r => orderOutstanding(r.o) > 0 && !lineIsDone(r.l));
  if (M.brand) rows = rows.filter(r => (r.l.brand || "") === M.brand);
  if (M.unit) rows = rows.filter(r => (r.l.unit || "") === M.unit);
  if (M.status) rows = rows.filter(r => r.l.status === M.status);
  if (M.cls) rows = rows.filter(r => M.cls === "tanpa" ? !(r.l.class && r.l.class !== "#REF!") : r.l.class === M.cls);
  if (M.mat) rows = rows.filter(r => M.mat === "tanpa" ? !(r.l.mat) : (r.l.mat || "").toUpperCase().includes(M.mat.toUpperCase().split(" ")[0]) && (M.mat === "Material" ? !/NON/i.test(r.l.mat || "") : /NON/i.test(r.l.mat || "")));
  if (M.po) {
    if (M.po === "sudah") rows = rows.filter(r => r.l.po);
    else if (M.po === "belum") rows = rows.filter(r => !r.l.po);
    else if (M.po === "selesai") rows = rows.filter(r => r.o.poState === "done");
    else if (M.po === "sebagian") rows = rows.filter(r => r.o.poState === "partial");
  }
  if (M.from) rows = rows.filter(r => r.l.date && r.l.date >= M.from);
  if (M.to) rows = rows.filter(r => r.l.date && r.l.date <= M.to);
  if (q) rows = rows.filter(r => [r.l.unit, r.l.wo, r.l.ir, r.l.po, r.l.pn, r.l.stock, r.l.desc, r.l.pnDesc, r.l.supplier].join(" ").toLowerCase().includes(q));
  if (M.distinctWO) {
    const seen = new Set();
    rows = rows.filter(r => { if (!r.l.wo || seen.has(r.l.wo)) return false; seen.add(r.l.wo); return true; });
  }
  const col = M_COLS.find(c => c.key === M.sortKey) || M_COLS[0];
  rows.sort((a, b) => {
    const va = col.get(a.l), vb = col.get(b.l);
    const cmp = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
    return cmp * M.sortDir;
  });
  return rows;
}
function renderMaster() {
  if (!_masterOptsBuilt) {
    const brands = [...new Set(allLines().map(l => l.brand).filter(Boolean))].sort();
    $("#mBrand").innerHTML = `<option value="">Semua Brand</option>` + brands.map(b => `<option>${esc(b)}</option>`).join("");
    const units = [...new Set(allLines().map(l => l.unit).filter(Boolean))].sort();
    $("#mUnit").innerHTML = `<option value="">Semua Unit</option>` + units.map(u => `<option>${esc(u)}</option>`).join("");
    $("#mCols").innerHTML = M_COLS.map(c => `<label><input type="checkbox" data-col="${c.key}" ${M.visible[c.key] ? "checked" : ""}> ${esc(c.label)}</label>`).join("");
    $$("#mCols input").forEach(cb => cb.addEventListener("change", () => { M.visible[cb.dataset.col] = cb.checked; renderMaster(); }));
    _masterOptsBuilt = true;
  }
  const rows = masterRows();
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / M.pageSize));
  if (M.page > pages) M.page = pages;
  const start = (M.page - 1) * M.pageSize;
  const pageRows = rows.slice(start, start + M.pageSize);
  const visCols = M_COLS.filter(c => M.visible[c.key]);
  $("#masterTable").innerHTML = `<thead><tr>${visCols.map(c => `<th class="sortable ${c.num ? "num" : ""}" data-sort="${c.key}">${esc(c.label)}${M.sortKey === c.key ? (M.sortDir === 1 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
  <tbody>${pageRows.map((r, i) => {
    const gi = start + i;
    const cells = visCols.map(c => {
      const v = c.fmt ? c.fmt(r.l) : c.get(r.l);
      const disp = c.pill ? pill(r.l.status) : esc(v === "" || v === null || v === undefined ? "—" : v);
      return `<td class="${c.num ? "num" : ""}${c.wrap ? " wrapcell" : ""}">${disp}</td>`;
    }).join("");
    const detail = M.expanded === gi ? `<tr class="master-detail"><td colspan="${visCols.length}">
      <b>${esc(r.l.ir ? "IR " + r.l.ir : "Finding — WO " + (r.l.wo || "—"))}</b> • ${esc(r.l.desc || "")} • Unit ${esc(r.l.unit)} • ${esc(r.l.model || "")} ${esc(r.l.brand || "")}<br>
      PN ${esc(r.l.pn)} — ${esc(r.l.pnDesc || "")} • Qty ${r.l.qty} • Stock Code ${esc(r.l.stock || "—")} • SOH WHS ${r.l.soh ?? "—"} • RO ${esc(r.l.ro || "—")} • PO ${esc(r.l.po || "—")} (${r.l.poReceivedQty ?? "—"}/${r.l.poOrderQty ?? "—"}, outstanding ${r.l.poOutstandingQty ?? "—"})<br>
      ETA/Promise: ${r.l.etaDate ? fmtDate(r.l.etaDate) + " (" + esc(r.l.etaLabel || "ETA") + ")" : "—"} • Supplier: ${esc(r.l.supplier || "—")} • Week ${esc(r.l.week || "—")} • Execution: ${esc(r.l.exec || "—")} • Harga: ${fmtRp(r.l.actPrice || 0)}<br>
      <span class="reason">${esc(r.l.autoReason || "")}</span></td></tr>` : "";
    return `<tr data-gi="${gi}">${cells}</tr>${detail}`;
  }).join("") || `<tr><td colspan="${visCols.length}" class="empty">Tidak ada baris yang cocok dengan filter.</td></tr>`}</tbody>`;
  $("#masterCount").textContent = `${fmtNum(total)} baris (dari ${fmtNum(allLines().length)} total) • halaman ${M.page}/${pages} • ${M.pageSize} per halaman`;
  $("#masterPager").innerHTML = `<button class="chip pg-btn" id="pgPrev" type="button" ${M.page <= 1 ? "disabled" : ""}>← Sebelumnya</button>
    <span>Halaman ${M.page} / ${pages}</span>
    <button class="chip pg-btn" id="pgNext" type="button" ${M.page >= pages ? "disabled" : ""}>Berikutnya →</button>
    <label>Per halaman <select id="pgSize">${[25, 50, 100, 250].map(n => `<option ${n === M.pageSize ? "selected" : ""}>${n}</option>`).join("")}</select></label>`;
  $("#pgPrev").onclick = () => { if (M.page > 1) { M.page--; renderMaster(); } };
  $("#pgNext").onclick = () => { if (M.page < pages) { M.page++; renderMaster(); } };
  $("#pgSize").onchange = e => { M.pageSize = parseInt(e.target.value, 10); M.page = 1; renderMaster(); };
  $$("#masterTable th.sortable").forEach(th => th.addEventListener("click", () => {
    const k = th.dataset.sort;
    if (M.sortKey === k) M.sortDir *= -1; else { M.sortKey = k; M.sortDir = 1; }
    renderMaster();
  }));
  $$("#masterTable tbody tr[data-gi]").forEach(tr => tr.addEventListener("click", () => {
    const gi = parseInt(tr.dataset.gi, 10);
    M.expanded = M.expanded === gi ? -1 : gi;
    renderMaster();
  }));
}

/* ---------- Data Update info ---------- */
function renderDsInfo() {
  const m = DATA && DATA.meta ? DATA.meta : {};
  const card = (l, v, s) => `<div class="kpi" style="cursor:default"><div class="l">${esc(l)}</div><div class="v" style="font-size:19px">${esc(v)}</div><div class="s">${esc(s)}</div></div>`;
  $("#dsInfo").innerHTML =
    card("File Sumber", m.filename || m.source || "—", "nama file Excel terakhir") +
    card("Tanggal Snapshot", fmtDate(m.snapshot || ""), "tanggal Inp Date terakhir di data") +
    card("Upload Terakhir", m.uploadedAt ? fmtDateTime(m.uploadedAt) : "—", "waktu file tersimpan di Google Sheet") +
    card("Status Sync", liveOk ? "Live: Google Sheet" : "Snapshot: data.json", liveOk ? "data dibaca dari Sheet" : "Apps Script tidak merespons / belum aktif") +
    card("Total Baris", fmtNum(m.rows || 0), "baris part") +
    card("Total Order", fmtNum(m.orders || 0), "order • " + fmtNum(m.irOrders || 0) + " ber-IR");
}

/* ---------- Shell init ---------- */
let _shellInit = false;
function initShell() {
  applyTheme(getTheme());
  if (_shellInit) return;
  _shellInit = true;
  $("#collapseBtn").addEventListener("click", () => { $("#app").classList.toggle("collapsed"); setTimeout(resizeCharts, 200); });
  $("#menuBtn").addEventListener("click", () => $("#app").classList.toggle("nav-open"));
  $("#scrim").addEventListener("click", () => $("#app").classList.remove("nav-open"));
  $("#themeBtn").addEventListener("click", toggleTheme);
  $$(".theme-opt").forEach(b => b.addEventListener("click", () => { applyTheme(b.dataset.themeOpt); renderCurrent(); }));
  $("#refreshBtn").addEventListener("click", async () => {
    const b = $("#refreshBtn"); b.disabled = true; b.textContent = "…";
    await fetchLive();
    b.disabled = false; b.textContent = "↻";
  });
  $("#globalSearch").addEventListener("keydown", e => {
    if (e.key === "Enter" && e.target.value.trim()) goMaster({ q: e.target.value.trim() });
  });
  // Unit page controls
  $("#unitSort").addEventListener("change", e => { unitSort = e.target.value; renderUnits(); });
  $("#unitSearch").addEventListener("input", e => { unitQ = e.target.value; renderUnits(); });
  // ETA tabs
  $("#etaTabUpcoming").addEventListener("click", () => { etaTab = "upcoming"; renderEtaTable(); });
  $("#etaTabOverdue").addEventListener("click", () => { etaTab = "overdue"; renderEtaTable(); });
  $("#etaTabAll").addEventListener("click", () => { etaTab = "all"; renderEtaTable(); });
  // Daily range
  $("#dailyRange").addEventListener("change", () => renderAchievement());
  // Warehouse
  $("#stockBtn").addEventListener("click", checkStock);
  $("#stockInput").addEventListener("keydown", e => { if (e.key === "Enter") checkStock(); });
  // Drawer
  $("#drawerClose").addEventListener("click", closeDrawer);
  $("#drawerScrim").addEventListener("click", closeDrawer);
  // Upload panel (ids sama seperti versi lama — refreshUploadPanel/uploadExcel memakainya)
  $("#unlockUploadBtn").addEventListener("click", unlockUpload);
  $("#lockUploadBtn").addEventListener("click", lockUpload);
  $("#uploadBtn").addEventListener("click", uploadExcel);
  $("#uploadPin").addEventListener("keydown", e => { if (e.key === "Enter") unlockUpload(); });
  // Master filters
  const readM = () => {
    M.q = $("#mq").value; M.brand = $("#mBrand").value; M.unit = $("#mUnit").value;
    M.po = $("#mPo").value; M.status = $("#mStatus").value; M.cls = $("#mClass").value;
    M.mat = $("#mMat").value; M.from = $("#mDateFrom").value; M.to = $("#mDateTo").value;
    M.page = 1; M.expanded = -1; renderMaster();
  };
  ["mq", "mBrand", "mUnit", "mPo", "mStatus", "mClass", "mMat", "mDateFrom", "mDateTo"].forEach(id => {
    const el = $("#" + id);
    el.addEventListener(id === "mq" ? "input" : "change", readM);
  });
  $("#mReset").addEventListener("click", () => {
    location.hash = "#/master";
    M.q = ""; M.brand = ""; M.unit = ""; M.po = ""; M.status = ""; M.cls = ""; M.mat = ""; M.from = ""; M.to = "";
    M.ir = false; M.done = false; M.distinctWO = false; M.outstanding = false;
    M.page = 1; M.expanded = -1;
    ["mq", "mBrand", "mUnit", "mPo", "mStatus", "mClass", "mMat", "mDateFrom", "mDateTo"].forEach(id => { $("#" + id).value = ""; });
    renderMaster();
  });
  $("#mColsBtn").addEventListener("click", () => { const el = $("#mCols"); el.hidden = !el.hidden; });
}
applyTheme(getTheme());
loadData();
