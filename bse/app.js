/* Monitoring Orderan Daily — public site. Data: data.json snapshot,
 * atau live dari Google Sheet via Apps Script kalau APPS_SCRIPT_URL
 * di config.js sudah diisi. Upload Excel harian: PIN-gated, PIN dicek
 * server-side di Apps Script (sama seperti situs Inspection/Shutdown).
 * Data: data.json snapshot (DAILY_MASTER P1 + 14V + SOH WHS).
 * Aturan (sama persis dengan artifact Muse Monitoring Orderan Daily):
 * - P1 header baris 15; 14V header baris 5; SOH WHS dari kolom SOH WHS P1.
 * - Join 14V dengan (IR, Stock Code), match pertama yang dipakai.
 * - Auto-status per baris: Done Supply kalau (Received or 0) >= (Order or 0)
 *   saat ada PO, atau PO Outstanding == 0, atau CLASS=ACTIVE dan
 *   RO=STORES dan SOH WHS >= Qty; Partial Received kalau 0<Received<Order;
 *   Waiting Supply kalau ada PO tapi Received 0; Waiting RO kalau belum ada
 *   PO; No Status kalau baris belum ada di 14V. PURCHASE AS tidak pernah
 *   Done via stok — wajib lewat PO. PO "0" / RO "0" dianggap kosong.
 *   TIDAK ada status Cancelled: baris RO=CANCELLED jatuh ke Waiting RO.
 * - ETA = PO ETA (kolom BL 14V) kalau ada, kalau tidak PO Promise Date (BK),
 *   dilabeli ETA / Promise. Nilai BL berbentuk teks yyyymmdd (mis. 20260831)
 *   ikut diparse jadi tanggal.
 * - REMARK hanya tampil di baris Done Supply; baris lain "—".
 * - Per order: status = baris paling tertinggal (No Status paling tertinggal,
 *   lalu Waiting RO, Waiting Supply, Partial Received, Done);
 *   Sebagian Done kalau sebagian baris Done; progress = baris Done /
 *   total baris. Order tanpa IR dikelompokkan per WO+Unit+DESC+date.
 */
let DATA=null, monthFilter="all", stageFilter="";
let sessionPin="", uploadUnlocked=false, liveNote="";
const CFG = window.BSE_CONFIG || { APPS_SCRIPT_URL: "" };
const $=s=>document.querySelector(s);
const fmtRp=n=>new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:0}).format(n||0);
const fmtDate=s=>{if(!s)return "—";const d=new Date(s+"T00:00:00");if(isNaN(d))return s;return d.toLocaleDateString("id-ID",{day:"numeric",month:"short",year:"numeric"});};
const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const pill=s=>`<span class="pill st-${esc(String(s).replace(/ /g,""))}">${esc(s)}</span>`;
const roDot=ro=>({"FINALIZED":"green","STORES":"blue","PURCHASING":"yellow","CANCELLED":"red"}[ro]||"grey");
const pct=(a,b)=>b?Math.round(a/b*100):0;

loadData();
async function loadData(){
  try{
    const res=await fetch("data.json",{cache:"no-store"});
    DATA=await res.json();
  }catch(e){
    $("#units").innerHTML=`<div class="empty">Gagal memuat data.json: ${esc(e.message)}</div>`;
    return;
  }
  init();
  await fetchLive();
}

function lastUpdateText(){
  const m=DATA.meta||{};
  let when=m.uploadedAt||m.snapshot||"1 Des 2026";
  if(typeof when==="string"&&when.length>10) when=when.slice(0,10);
  const file=m.filename||m.source||"";
  return "Terakhir update: "+fmtDate(when)+(file?(" • "+file):"")+" • "+(m.rows||0).toLocaleString("id-ID")+" baris • "+(m.orders||0)+" order";
}
function rerenderAll(){
  $("#lastUpdate").textContent=lastUpdateText();
  renderKpis(); renderPipe(); renderAchievement(); renderAging(); renderPoSummary(); fillUnitSel(); renderUnits();
}

function init(){
  $("#lastUpdate").textContent=lastUpdateText();
  renderKpis(); renderPipe(); renderAchievement(); renderAging(); renderPoSummary(); fillUnitSel();
  ["q","unitSel","poSel","statusSel","classSel"].forEach(id=>$("#"+id).addEventListener("input",renderUnits));
  $("#backBtn").addEventListener("click",showList);
  const ub=$("#unlockUploadBtn"); if(ub) ub.addEventListener("click",unlockUpload);
  const lb=$("#lockUploadBtn"); if(lb) lb.addEventListener("click",lockUpload);
  const up=$("#uploadBtn"); if(up) up.addEventListener("click",uploadExcel);
  const pin=$("#uploadPin"); if(pin) pin.addEventListener("keydown",e=>{if(e.key==="Enter") unlockUpload();});
  refreshUploadPanel();
  renderUnits();
}
function orders(){return DATA.orders;}
function lineDone(o){return o.lines.filter(l=>l.status==="Done Supply"||l.status==="Executed").length;}
function renderKpis(){
  const m=DATA.meta, os=orders();
  const doneLines=os.reduce((a,o)=>a+lineDone(o),0), totalLines=os.reduce((a,o)=>a+o.totalLines,0);
  const belumPO=os.filter(o=>!o.po).length;
  const outstanding=os.reduce((a,o)=>a+Math.max(0,o.totalPrice - o.lines.filter(l=>l.status==="Done Supply"||l.status==="Executed").reduce((x,l)=>x+(l.actPrice||0),0)),0);
  const cards=[
    ["Total Order",os.length,"order"],
    ["Total IR",m.totalIR,"IR unik (setelah dirapikan)"],
    ["Total WO",m.totalFinding,"WO distinct"],
    ["% Done (baris)",pct(doneLines,totalLines)+"%",doneLines.toLocaleString("id-ID")+" / "+totalLines.toLocaleString("id-ID")+" baris"],
    ["Order Belum PO",belumPO,"order tanpa PO"],
    ["Nilai Outstanding","Rp "+(outstanding/1e9).toFixed(1)+" M","dari total Rp "+(os.reduce((a,o)=>a+o.totalPrice,0)/1e9).toFixed(1)+" M"],
  ];
  $("#kpis").innerHTML=cards.map(c=>`<div class="kpi"><div class="l">${c[0]}</div><div class="v">${c[1]}</div><div class="s">${c[2]}</div></div>`).join("");
}
function renderPipe(){
  const counts={}; orders().forEach(o=>counts[o.status]=(counts[o.status]||0)+1);
  const stages=["Waiting RO","Waiting Supply","Partial Received","Sebagian Done","Done Supply"];
  const colors={"Waiting RO":"#38bdf8","Waiting Supply":"#f59e0b","Partial Received":"#2dd4bf","Sebagian Done":"#a78bfa","Done Supply":"#22c55e"};
  const total=orders().length;
  $("#pipeBar").innerHTML=stages.map(s=>`<i style="width:${(counts[s]||0)/total*100}%;background:${colors[s]}" title="${s}: ${counts[s]||0}"></i>`).join("");
  $("#pipeStages").innerHTML=stages.map(s=>`<button class="stage ${stageFilter===s?"active":""}" data-s="${s}"><div class="n">${counts[s]||0}</div><div class="t">${s}</div></button>`).join("")
    + `<button class="stage ${stageFilter==="No Status"?"active":""}" data-s="No Status"><div class="n">${counts["No Status"]||0}</div><div class="t">No Status (belum ada di 14V)</div></button>`;
  document.querySelectorAll("#pipeStages .stage").forEach(b=>b.addEventListener("click",()=>{
    stageFilter = stageFilter===b.dataset.s ? "" : b.dataset.s;
    $("#statusSel").value = stageFilter;
    renderPipe(); renderUnits();
    document.getElementById("listView").scrollIntoView({behavior:"smooth"});
  }));
}
function renderAchievement(){
  const chips=[["all","Semua Bulan"],...DATA.months.map(m=>[m.key,m.label])];
  $("#monthChips").innerHTML=chips.map(([k,l])=>`<button class="chip ${monthFilter===k?"active":""}" data-m="${k}">${l}</button>`).join("");
  document.querySelectorAll("#monthChips .chip").forEach(b=>b.addEventListener("click",()=>{monthFilter=b.dataset.m;renderAchievement();}));
  let html="";
  const months = monthFilter==="all" ? DATA.months : DATA.months.filter(x=>x.key===monthFilter);
  months.forEach(mm=>{
    html+=`<div class="ach-row"><div><b>${mm.label}</b><br><span class="note">Order baru di bulan ini</span></div><div class="pct">${mm.findings} order</div></div>`;
    const ws=DATA.weeks.filter(w=>w.month===mm.key);
    ws.forEach(w=>{html+=`<div class="ach-row"><div>Week ${w.week}</div><div class="pct">${w.findings} order</div></div>`;});
  });
  if(monthFilter==="all") html+=`<div class="note" style="margin-top:8px">Total order Sep–Des 2026: ${DATA.months.reduce((a,x)=>a+x.findings,0)} order (tanggal order dari kolom Date P1).</div>`;
  $("#achievement").innerHTML=html;
}
function renderAging(){
  const ref=DATA.meta.snapshot||"2026-12-01";
  const lines=orders().flatMap(o=>o.lines);
  const overdue=lines.filter(l=>l.etaDate&&l.etaDate<ref&&l.status!=="Done Supply"&&l.status!=="Executed");
  const noEta=lines.filter(l=>l.po&&l.po!=="0"&&!l.etaDate);
  const groups={};
  overdue.forEach(l=>{
    const k=(l.po||"—")+"|"+(l.supplier||"—")+"|"+l.etaDate+"|"+(l.etaLabel||"");
    (groups[k]=groups[k]||{po:l.po,sup:l.supplier,eta:l.etaDate,label:l.etaLabel,n:0}).n++;
  });
  const top=Object.values(groups).sort((a,b)=>b.n-a.n).slice(0,10);
  let html=`<div class="ach-row"><div><b>${overdue.length} baris PO lewat ETA/Promise</b><br><span class="note">ETA/Promise sebelum ${fmtDate(ref)} dan belum Done Supply</span></div><div class="pct">${noEta.length} baris PO tanpa ETA</div></div>`;
  if(top.length){
    html+=top.map(g=>`<div class="ach-row"><div>PO ${esc(g.po)} • ${esc(g.sup||"—")}</div><div class="pct">${esc(g.label||"")} ${fmtDate(g.eta)} • ${g.n} baris</div></div>`).join("");
  }else{
    html+=`<div class="note" style="margin-top:8px">Tidak ada baris PO yang lewat ETA/Promise.</div>`;
  }
  html+=`<div class="note" style="margin-top:8px">Tanggal dari PO ETA (kolom BL 14V) bila ada, selain itu PO Promise Date (BK) — dilabeli ETA / Promise.</div>`;
  $("#aging").innerHTML=html;
}
function renderPoSummary(){
  const os=orders();
  const sudah=os.filter(o=>o.po).length, belum=os.length-sudah;
  const selesai=os.filter(o=>o.poState==="done").length, sebagian=os.filter(o=>o.poState==="partial").length;
  const lines=os.flatMap(o=>o.lines);
  const full=lines.filter(l=>l.poOrderQty&&l.poReceivedQty>=l.poOrderQty).length;
  const nAct=lines.filter(l=>l.class==="ACTIVE").length, nPur=lines.filter(l=>l.class==="PURCHASE AS").length;
  const m=DATA.meta||{};
  $("#poSummary").innerHTML=`Coverage PO: <b>${pct(sudah,os.length)}%</b> (${sudah} dari ${os.length} order sudah PO, ${belum} belum PO) • PO Selesai: <b>${selesai}</b> order • PO Sebagian: <b>${sebagian}</b> order • Baris PO diterima penuh: <b>${full}</b> • Classification: ACTIVE <b>${nAct}</b> baris • PURCHASE AS <b>${nPur}</b> baris • ETA asli (BL): <b>${m.etaRows||0}</b> baris • Promise (BK): <b>${m.promiseRows||0}</b> baris • Tanpa ETA: <b>${m.noEtaRows||0}</b> baris • Belum ada di 14V: <b>${m.unmatched||0}</b> baris • ETA ditampilkan dari PO ETA (BL), fallback PO Promise Date (BK), dilabeli ETA / Promise. SOH ditampilkan dari WHS. REMARK hanya tampil kalau baris sudah supply.`;
}
function fillUnitSel(){
  const units=[...new Set(orders().map(o=>o.unit).filter(Boolean))].sort();
  $("#unitSel").innerHTML=`<option value="">Semua Unit</option>`+units.map(u=>`<option>${esc(u)}</option>`).join("");
}
function filtered(){
  const q=$("#q").value.trim().toLowerCase(), u=$("#unitSel").value, po=$("#poSel").value, st=$("#statusSel").value, cl=$("#classSel").value;
  return orders().filter(o=>{
    if(u&&o.unit!==u) return false;
    if(st&&o.status!==st) return false;
    if(cl&&!o.lines.some(l=>cl==="tanpa"?!(l.class):l.class===cl)) return false;
    if(po==="sudah"&&!o.po) return false;
    if(po==="belum"&&o.po) return false;
    if(po==="selesai"&&o.poState!=="done") return false;
    if(po==="sebagian"&&o.poState!=="partial") return false;
    if(q){
      const hay=[o.ir,o.wo,o.unit,o.desc,o.model,o.brand,...o.lines.map(l=>l.pn+" "+l.pnDesc)].join(" ").toLowerCase();
      if(!hay.includes(q)) return false;
    }
    return true;
  });
}
function renderUnits(){
  const list=filtered();
  const byUnit={};
  list.forEach(o=>{(byUnit[o.unit||"—"]??=[]).push(o);});
  const units=Object.keys(byUnit).sort((a,b)=>{
    const pa=unitProgress(byUnit[b])-unitProgress(byUnit[a]); return pa!==0?pa:byUnit[b].length-byUnit[a].length;
  });
  $("#countNote").textContent=list.length+" order ditampilkan dari "+orders().length+" order • "+units.length+" unit";
  if(!units.length){$("#units").innerHTML=`<div class="empty">Tidak ada order yang cocok dengan filter.</div>`;return;}
  $("#units").innerHTML=units.map(u=>{
    const os=byUnit[u];
    const done=os.reduce((a,o)=>a+lineDone(o),0), tot=os.reduce((a,o)=>a+o.totalLines,0);
    const cnt={}; os.forEach(o=>cnt[o.status]=(cnt[o.status]||0)+1);
    const breakdown=Object.entries(cnt).map(([k,v])=>`${k}: ${v}`).join(" • ");
    return `<details class="card unit">
      <summary><span class="uname">${esc(u)}</span><span class="ustat">${os.length} order • ${done}/${tot} baris Done • ${pct(done,tot)}%</span><span class="ubar"><i style="width:${pct(done,tot)}%"></i></span><span class="ustat">${esc(breakdown)}</span></summary>
      <div>${os.map(orderCard).join("")}</div>
    </details>`;
  }).join("");
  document.querySelectorAll("#units .order").forEach(el=>el.addEventListener("click",()=>showDetail(el.dataset.key)));
}
function unitProgress(os){const d=os.reduce((a,o)=>a+lineDone(o),0),t=os.reduce((a,o)=>a+o.totalLines,0);return t?d/t:0;}
function roSummary(o){const s=[...new Set(o.lines.map(l=>l.ro).filter(r=>r&&r!=="0"))];return s.length?s.join(", "):"Belum ada RO";}
function orderCard(o){
  const title=o.ir?("IR "+o.ir):("Order — "+(o.wo?("WO "+o.wo):o.unit));
  const poLine=o.status==="No Status"
    ? "Belum ada di 14V"
    : (o.po?("PO "+esc(o.pos.join(", "))+" • Received "+o.poReceivedQty+"/"+o.poOrderQty):("Belum PO • RO: "+esc(roSummary(o))));
  return `<div class="order" data-key="${esc(o.key||o.ir||("WO:"+o.wo))}">
    <div class="top"><span class="ir">${esc(title)}</span>${pill(o.status)}</div>
    <div class="desc">${esc(o.desc||"")}</div>
    <div class="meta">Unit ${esc(o.unit)} • ${esc(o.model||"")} ${esc(o.brand||"")} • WO ${esc(o.wo||"—")} • ${fmtDate(o.date)} • Week ${esc(o.week||"—")} • ${o.done}/${o.totalLines} baris Done • ${o.progress}% • Nilai ${fmtRp(o.totalPrice)}</div>
    <div class="meta">${poLine}${o.etaDate?(" • "+esc(o.etaLabel||"ETA")+" "+fmtDate(o.etaDate)):""}</div>
  </div>`;
}
function showList(){$("#detailView").hidden=true;$("#listView").hidden=false;$("#dashboard").hidden=false;window.scrollTo(0,0);}
function showDetail(key){
  const o=orders().find(x=>(x.key||x.ir||("WO:"+x.wo))===key)||orders().find(x=>x.ir===key);
  if(!o) return;
  const steps=["Waiting RO","Waiting Supply","Partial Received","Done Supply"];
  const stepIdx=o.status==="Done Supply"?3:(o.status==="Sebagian Done"?2:(o.status==="Waiting Supply"?1:0));
  const title=o.ir?("IR "+o.ir):("Order — "+(o.wo?("WO "+o.wo):o.unit));
  let poText=o.status==="No Status"?"Belum ada di 14V":("Belum PO • RO: "+roSummary(o));
  if(o.po){
    poText="Sudah PO: PO "+o.pos.join(", ")+" • Received "+o.poReceivedQty+"/"+o.poOrderQty+" dari 14V";
    if(o.etaDate) poText+=" • "+(o.etaLabel||"ETA")+" terdekat "+fmtDate(o.etaDate);
  }
  $("#detail").innerHTML=`
  <div class="card">
    <div class="top" style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><h2 style="margin:0">${esc(title)}</h2>${pill(o.status)}</div>
    <div style="font-weight:700;margin-top:6px">${esc(o.desc||"")}</div>
    <div class="meta" style="color:var(--muted);font-size:13px;margin-top:6px">Unit ${esc(o.unit)} • ${esc(o.model||"")} (${esc(o.brand||"")}) • WO ${esc(o.wo||"—")} • Input ${fmtDate(o.date)} • Week ${esc(o.week||"—")}<br>Nilai part ${fmtRp(o.totalPrice)} • ${esc(poText)}</div>
    <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:12px"><span>${o.done} dari ${o.totalLines} baris part Done Supply</span><b style="font-size:26px;color:${o.progress>=75?"var(--green)":o.progress>0?"var(--amber2)":"var(--red)"}">${o.progress}%</b></div>
    <div class="progress"><i style="width:${o.progress}%"></i></div>
    <div class="stepper">${steps.map((s,i)=>`<div class="step ${i<stepIdx?"done":i===stepIdx?"on":""}">${s}</div>`).join("")}</div>
  </div>
  <div class="lines"><h2>BARIS PART (${o.totalLines})</h2>${o.lines.map(lineCard).join("")}</div>`;
  $("#listView").hidden=true;$("#dashboard").hidden=true;$("#detailView").hidden=false;window.scrollTo(0,0);
}
function lineCard(l){
  const recv=(l.poOrderQty!=null)?`${l.poReceivedQty??"—"}/${l.poOrderQty}`:"—";
  const hasPo=!!(l.po&&l.po!=="0");
  const cls=(l.class&&l.class!=="#REF!")?l.class:"—";
  const sohLain=`SSCP ${l.sohSscp??"—"} • ACP ${l.sohAcp??"—"} • WKP ${l.sohWkp??"—"} • PROD ${l.sohProd??"—"}`;
  const chips=[
    ["Classification",`<span class="dot ${cls==="ACTIVE"?"blue":cls==="PURCHASE AS"?"yellow":"grey"}"></span>${esc(cls)}`],
    ...((hasPo&&l.class!=="PURCHASE AS")?[]:[["RO Status",`<span class="dot ${roDot(l.ro)}"></span>${esc(l.ro||"—")}`]]),
    ["PO",esc(l.po||"Belum PO")],
    ["Received",esc(recv)],
    ["Supplier",esc((!l.supplier||l.supplier==="0")?"—":l.supplier)],
    ["ETA / Promise",l.etaDate?esc(fmtDate(l.etaDate)+" ("+l.etaLabel+")"):"—"],
    ["SOH (WHS)",esc(l.soh??"—")],
    ["SOH Lain",esc(sohLain)],
    ["REMARK",esc(l.remark||"—")],
  ];
  return `<div class="line">
    <div class="ltop"><div><span class="pn">${esc(l.pn)}</span> × ${esc(l.qty)}<div class="pd">${esc(l.pnDesc||"")}</div></div>${pill(l.status)}</div>
    <div class="info">${chips.map(c=>`<div class="infochip"><div class="l">${c[0]}</div><div class="v">${c[1]}</div></div>`).join("")}</div>
    <div class="reason">${esc(l.autoReason||"")}</div>
  </div>`;
}

/* --- Excel parsing + upload (shared logic, tested in Node) ---
 * Aturan yang dipakai (port persis build_bse.py, sama dengan data.json):
 * - P1 header baris 15, data dari baris 16; 14V header baris 5.
 *   Baris 1-14 P1 adalah catatan acak di atas header — diabaikan.
 * - Join 14V dengan (IR, Stock Code), match pertama yang dipakai.
 * - SOH WHS dari kolom SOH WHS P1 (kol 21); SOH per warehouse lain
 *   (SSCP/ACP/WKP/PROD) ikut disimpan untuk tampilan.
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
  const mon={JAN:"01",FEB:"02",MAR:"03",APR:"04",MAY:"05",MEI:"05",JUN:"06",JUL:"07",AUG:"08",AGU:"08",SEP:"09",OCT:"10",OKT:"10",NOV:"11",DEC:"12",DES:"12"};
  const m2=s.match(/^(\d{1,2})[-\s]([A-Za-z]{3,})[-\s](\d{2}|\d{4})$/);
  if(m2&&mon[m2[2].toUpperCase().slice(0,3)]){
    let y=m2[3]; if(y.length===2) y=(Number(y)>=70?"19":"20")+y;
    return y+"-"+mon[m2[2].toUpperCase().slice(0,3)]+"-"+m2[1].padStart(2,"0");
  }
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
function cleanRemark(raw){
  const t=strVal(raw);
  if(!t) return "";
  const u=t.toUpperCase();
  if(u==="DONE"||u==="COMPLETED") return "Selesai";
  if(u==="CLOSED") return "Closed";
  if(u==="BACKLOG") return "Backlog";
  if(u==="WAIT PO"||u==="WAITPO") return "Wait PO";
  if(u==="CANCEL") return "Cancel";
  if(/^RS\d+$/.test(u)) return "PO "+u;
  if(/^T\d+\/\d+$/.test(u)) return u;
  return t;
}
function isoWeek(iso){
  const d=new Date(iso+"T00:00:00Z");
  const day=(d.getUTCDay()+6)%7;
  d.setUTCDate(d.getUTCDate()-day+3);
  const firstThu=new Date(Date.UTC(d.getUTCFullYear(),0,4));
  const fday=(firstThu.getUTCDay()+6)%7;
  firstThu.setUTCDate(firstThu.getUTCDate()-fday+3);
  return String(1+Math.round((d-firstThu)/(7*86400000)));
}
function parseBseWorkbook(XLSX,wb,filename){
  const ID_MONTHS=["Jan","Feb","Mar","Apr","Mei","Jun","Jul","Agu","Sep","Okt","Nov","Des"];
  // 14V: header baris 5, data dari baris 6. Kolom (0-based): 18 IR/PR No,
  // 24 Stock Code, 42 RO Status, 46 PO No, 52 Supplier, 54 PO Order Qty,
  // 55 PO Received Qty, 56 PO Outstanding Qty, 62 Promise Date (BK),
  // 63 PO ETA (BL). Join (IR, Stock Code), match pertama menang.
  const v14={};
  sheetRows(wb,"14V",4).forEach(r=>{
    if(!r||r[18]===null||r[18]==="")return;
    const k=strVal(r[18])+"|"+strVal(r[24]);
    if(!(k in v14))v14[k]=r;
  });
  // P1: header baris 15, data dari baris 16. Kolom: 3 Date, 4 Unit,
  // 5 Brand, 6 Type, 7 WO, 8 IR/PR, 9 DESC, 10 PIC, 11 PN, 12 QTY,
  // 13 STOCK CODE, 14 PN DESC, 15 COST, 16 ACTUAL COST, 17 SOH SSCP,
  // 18 SOH ACP, 19 SOH WKP, 20 SOH WHS, 21 SOH PROD, 22 REMARK, 23 class P/A.
  const p1Rows=sheetRows(wb,"P1",14);
  const lines=[];
  let etaEta=0,etaPromise=0,etaNone=0,matched=0,unmatched=0;
  for(let idx=0;idx<p1Rows.length;idx++){
    const r=p1Rows[idx];
    if(!r||r[3]===null||r[3]===undefined)continue;
    const ir=strVal(r[8]),stock=strVal(r[13]);
    const clsRaw=strVal(r[23]);
    const cls=clsRaw==="A"?"ACTIVE":(clsRaw==="P"?"PURCHASE AS":"");
    const sohWhs=numOr(r[20],0);
    const m=v14[ir+"|"+stock];
    let po="",ro="",supplier="",poOrder=null,poRecv=null,poOut=null,eta="",etaLabel="";
    if(m){
      matched++;
      po=strVal(m[46]);ro=strVal(m[42]);
      poOrder=numOr(m[54],null);poRecv=numOr(m[55],null);poOut=numOr(m[56],null);
      supplier=strVal(m[52]);
      eta=excelDateToISO(m[63]);
      if(eta){etaLabel="ETA";}
      else{eta=excelDateToISO(m[62]);etaLabel=eta?"Promise":"";}
      if(etaLabel==="ETA")etaEta++;
      else if(etaLabel==="Promise")etaPromise++;
      else etaNone++;
    }else{
      unmatched++;
    }
    if(po==="0")po="";
    if(ro==="0")ro="";
    const qty=numOr(r[12],0);
    const l={no:16+idx,date:excelDateToISO(r[3]),unit:strVal(r[4]),
      model:strVal(r[6]),brand:strVal(r[5]),wo:strVal(r[7]),ir:ir,
      desc:strVal(r[9]),exec:"",mat:"",
      pn:strVal(r[11]),qty:qty,stock:stock,pnDesc:strVal(r[14]),
      price:numOr(r[15],0),actPrice:numOr(r[16],0),class:cls,
      soh:sohWhs,sohSscp:numOr(r[17],0),sohAcp:numOr(r[18],0),
      sohWkp:numOr(r[19],0),sohWhs:sohWhs,sohProd:numOr(r[21],0),
      ro:ro,po:po,poOrderQty:poOrder,poReceivedQty:poRecv,poOutstandingQty:poOut,
      etaDate:eta,etaLabel:etaLabel,supplier:supplier,week:"",status:"",autoReason:"",
      remark:""};
    if(l.date) l.week=isoWeek(l.date);
    const remarkRaw=strVal(r[22]);
    if(!m){
      l.status="No Status";l.autoReason="Belum ada di 14V";
    }else{
      const hasPo=po!=="";
      let done=false,reason="";
      if(hasPo&&(poRecv||0)>=(poOrder||0)){
        done=true;reason="Auto: PO "+po+" Received "+fmtInt(poRecv||0)+"/"+fmtInt(poOrder||0);
      }else if(hasPo&&poOut!==null&&poOut===0){
        done=true;reason="Auto: PO "+po+" Outstanding 0";
      }else if(cls==="ACTIVE"&&ro==="STORES"&&sohWhs!==null&&qty!==null&&sohWhs>=qty){
        done=true;reason="Auto: ACTIVE STORES SOH WHS "+fmtInt(sohWhs)+" >= Qty "+fmtInt(qty);
      }
      if(done){
        l.status="Done Supply";l.autoReason=reason;
      }else if(hasPo&&poOrder!==null&&poRecv!==null&&poRecv>0&&poRecv<poOrder){
        l.status="Partial Received";l.autoReason="Auto: PO "+po+" Received "+fmtInt(poRecv)+"/"+fmtInt(poOrder);
      }else if(hasPo){
        l.status="Waiting Supply";
        l.autoReason=poOrder!==null?("Auto: PO "+po+" Received "+fmtInt(poRecv||0)+"/"+fmtInt(poOrder)):("Auto: PO "+po+" (received belum terdata di 14V)");
      }else{
        l.status="Waiting RO";l.autoReason="Auto: belum ada PO";
      }
    }
    // REMARK: hanya tampil di baris Done Supply.
    if(l.status==="Done Supply") l.remark=cleanRemark(remarkRaw);
    lines.push(l);
  }
  // Kelompokkan jadi order (IR, kalau tidak ada IR: FND:unit|desc|date)
  const groups={},orderKeys=[];
  lines.forEach(l=>{
    const key=l.ir?l.ir:("FND:"+l.unit+"|"+l.desc+"|"+l.date);
    if(!groups[key]){groups[key]=[];orderKeys.push(key);}
    groups[key].push(l);
  });
  const RANK={"Waiting RO":0,"Waiting Supply":1,"Partial Received":2,"Done Supply":3,"Executed":3,"No Status":-1};
  function orderStatus(ls){
    const sts=ls.map(l=>l.status);
    if(sts.every(s=>s==="No Status"))return"No Status";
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
    if(pos.length){poState=(poOrder>0&&poRecv>=poOrder)?"done":(poRecv>0?"partial":"waiting");}
    let etaDate="",etaLabel="";
    for(const l of ls){if(l.etaDate){etaDate=l.etaDate;etaLabel=l.etaLabel;break;}}
    const sup=ls.map(l=>l.supplier).find(s=>s&&s!=="0")||"";
    return{ir:f.ir,wo:f.wo,unit:f.unit,model:f.model,brand:f.brand,desc:f.desc,date:f.date,week:f.week,
      lines:ls,totalLines:ls.length,done:done,progress:ls.length?pyRound(done/ls.length*100):0,
      status:orderStatus(ls),exec:"",
      po:pos.length?pos[0]:"",pos:pos,etaDate:etaDate,etaLabel:etaLabel,supplier:sup,
      totalPrice:ls.reduce((a,l)=>a+(l.actPrice||0),0),
      poOrderQty:poOrder,poReceivedQty:poRecv,poState:poState,key:key};
  });
  // Bulan / minggu: order distinct per bulan (Date P1) dan per ISO week.
  const woByWeek={},woByMonth={},weekMonth={};
  orders.forEach(o=>{
    if(!o.date)return;
    const mo=o.date.slice(0,7),wk=o.week;
    (woByMonth[mo]=woByMonth[mo]||new Set()).add(o.key);
    if(wk){(woByWeek[wk]=woByWeek[wk]||new Set()).add(o.key);
      if(mo){weekMonth[wk]=weekMonth[wk]||{};weekMonth[wk][mo]=(weekMonth[wk][mo]||0)+1;}}
  });
  const weeks=Object.keys(woByWeek).sort((a,b)=>Number(a)-Number(b)).map(w=>{
    let mk="";let best=0;
    Object.entries(weekMonth[w]||{}).forEach(([m,n])=>{if(n>best){best=n;mk=m;}});
    return{week:Number(w),findings:woByWeek[w].size,target:0,month:mk};
  });
  const months=Object.keys(woByMonth).sort().map(m=>{
    const y=Number(m.slice(0,4)),mo=Number(m.slice(5,7));
    return{key:m,label:ID_MONTHS[mo-1]+" "+y,findings:woByMonth[m].size,target:0};
  });
  const maxDate=lines.map(l=>l.date).filter(Boolean).sort().pop()||"";
  const totalActual=lines.reduce((a,l)=>a+(l.actPrice||0),0);
  const meta={title:"MONITORING ORDERAN DAILY | OPERATIONS CONTROL",
    year:2026,month:"Desember",week:49,
    totalFinding:new Set(lines.map(l=>l.wo).filter(Boolean)).size,
    totalIR:new Set(lines.map(l=>l.ir).filter(Boolean)).size,
    material:0,nonMaterial:0,executedWO:0,
    targetDaily:0,targetWeekly:0,targetMonthly:0,
    source:filename||"DAILY_MASTER_0_xnzd.xlsx",snapshot:maxDate,
    rows:lines.length,orders:orders.length,
    irOrders:orders.filter(o=>o.ir).length,
    unassignedGroups:orders.filter(o=>!o.ir).length,
    generated:new Date().toISOString().slice(0,10),
    totalActual:totalActual,
    matched:matched,unmatched:unmatched,
    etaRows:etaEta,promiseRows:etaPromise,noEtaRows:etaNone};
  return{meta:meta,months:months,weeks:weeks,orders:orders};
}

/* --- Live sync + upload panel --- */
function postToScript(body){
  return fetch(CFG.APPS_SCRIPT_URL,{
    method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},
    body:JSON.stringify(body)
  }).then(r=>r.json());
}
async function fetchLive(){
  if(!CFG.APPS_SCRIPT_URL)return false;
  try{
    const r=await fetch(CFG.APPS_SCRIPT_URL+"?action=get",{cache:"no-store"});
    const live=await r.json();
    if(live&&live.ok&&live.data&&Array.isArray(live.data.orders)){
      DATA=live.data;
      liveNote="Live sync aktif: data dibaca dari Google Sheet.";
      rerenderAll();refreshUploadPanel();
      return true;
    }
    liveNote="Apps Script merespons tapi data live tidak tersedia — menampilkan snapshot data.json.";
  }catch(e){
    liveNote="Live sync belum aktif / Apps Script tidak merespons — menampilkan snapshot data.json.";
  }
  refreshUploadPanel();
  return false;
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
    st.textContent=liveNote?liveNote+" ":""+"🔒 Terkunci — masukkan PIN untuk membuka upload. PIN sama dengan update Shutdown / Monitoring Daily Inspection.";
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
    data=parseBseWorkbook(XLSX,wb,file.name);
  }catch(e){setMsg("Gagal mem-parse Excel: "+e.message);return;}
  const lineCount=data.orders.reduce((a,o)=>a+o.lines.length,0);
  if(!data.orders.length||!lineCount){setMsg("File tidak berisi data order — cek sheet P1 / 14V.");return;}
  setMsg("Mengunggah ke Google Sheet: "+data.orders.length+" order, "+lineCount.toLocaleString("id-ID")+" baris…");
  let out;
  try{
    out=await postToScript({action:"uploadData",pin:sessionPin,filename:file.name,
      uploadedAt:new Date().toISOString(),data:data});
  }catch(e){setMsg("Gagal menghubungi Apps Script: "+e.message);return;}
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
