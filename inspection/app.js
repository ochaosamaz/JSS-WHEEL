/* Monitoring Daily Inspection — public site. Data: data.json snapshot,
 * atau live dari Google Sheet via Apps Script kalau APPS_SCRIPT_URL
 * di config.js sudah diisi. Upload Excel harian: PIN-gated, PIN dicek
 * server-side di Apps Script (sama seperti situs Shutdown). */
const CFG = window.INSPECTION_CONFIG || { APPS_SCRIPT_URL: "" };
let DATA=null, monthFilter="all", stageFilter="";
let sessionPin="", uploadUnlocked=false, liveNote="";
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
  let when=m.uploadedAt||m.snapshot||"30 Nov 2026";
  if(typeof when==="string"&&when.length>10) when=when.slice(0,10);
  const file=m.filename?(" • "+m.filename):"";
  return "Terakhir update: "+fmtDate(when)+file+" • "+(m.rows||0).toLocaleString("id-ID")+" baris • "+(m.orders||0)+" order";
}
function rerenderAll(){
  $("#lastUpdate").textContent=lastUpdateText();
  renderKpis(); renderPipe(); renderAchievement(); renderPoSummary(); renderBrands(); renderMatSplit(); renderDailyFinding(); renderTopUnits(); fillUnitSel(); renderUnits();
}

function init(){
  $("#lastUpdate").textContent=lastUpdateText();
  renderKpis(); renderPipe(); renderAchievement(); renderPoSummary(); renderBrands(); renderMatSplit(); renderDailyFinding(); renderTopUnits(); fillUnitSel();
  const sb=$("#stockBtn"); if(sb) sb.addEventListener("click",checkStock);
  const si=$("#stockInput"); if(si) si.addEventListener("keydown",e=>{if(e.key==="Enter") checkStock();});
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
    ["Total IR",m.totalIR,"IR valid"],
    ["Finding",m.totalFinding,"WO distinct"],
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
    + `<button class="stage" data-s=""><div class="n">${counts["No Status"]||0}</div><div class="t">No Status (belum IR)</div></button>`;
  document.querySelectorAll("#pipeStages .stage").forEach(b=>b.addEventListener("click",()=>{
    stageFilter = stageFilter===b.dataset.s ? "" : b.dataset.s;
    $("#statusSel").value = stageFilter==="No Status" ? "No Status" : (stages.includes(stageFilter)?stageFilter:"");
    renderPipe(); renderUnits();
    document.getElementById("listView").scrollIntoView({behavior:"smooth"});
  }));
}
function renderAchievement(){
  const chips=[["all","Semua Bulan"],...DATA.months.map(m=>[m.key,m.label])];
  $("#monthChips").innerHTML=chips.map(([k,l])=>`<button class="chip ${monthFilter===k?"active":""}" data-m="${k}">${l}</button>`).join("");
  document.querySelectorAll("#monthChips .chip").forEach(b=>b.addEventListener("click",()=>{monthFilter=b.dataset.m;renderAchievement();}));
  const m=DATA.meta;
  let html="";
  const months = monthFilter==="all" ? DATA.months : DATA.months.filter(x=>x.key===monthFilter);
  months.forEach(mm=>{
    html+=`<div class="ach-row"><div><b>${mm.label}</b><br><span class="note">Temuan vs target bulanan ${m.targetMonthly}</span></div><div class="pct">${mm.findings} / ${m.targetMonthly} — ${pct(mm.findings,m.targetMonthly)}%</div></div>
    <div class="progress" style="margin:6px 0 10px"><i style="width:${Math.min(100,pct(mm.findings,m.targetMonthly))}%"></i></div>`;
    const ws=DATA.weeks.filter(w=>w.month===mm.key);
    ws.forEach(w=>{html+=`<div class="ach-row"><div>Week ${w.week}</div><div class="pct">${w.findings} / ${m.targetWeekly} — ${pct(w.findings,m.targetWeekly)}%</div></div>`;});
  });
  if(monthFilter==="all") html+=`<div class="note" style="margin-top:8px">Total temuan Okt + Nov 2026: ${DATA.months.reduce((a,x)=>a+x.findings,0)} (target bulanan ${m.targetMonthly}, mingguan ${m.targetWeekly}, harian ${m.targetDaily})</div>`;
  $("#achievement").innerHTML=html;
}
function renderPoSummary(){
  const os=orders();
  const sudah=os.filter(o=>o.po).length, belum=os.length-sudah;
  const selesai=os.filter(o=>o.poState==="done").length, sebagian=os.filter(o=>o.poState==="partial").length;
  const lines=os.flatMap(o=>o.lines);
  const full=lines.filter(l=>l.poOrderQty&&l.poReceivedQty>=l.poOrderQty).length;
  const nAct=lines.filter(l=>l.class==="ACTIVE").length, nPur=lines.filter(l=>l.class==="PURCHASE AS").length;
  $("#poSummary").innerHTML=`Coverage PO: <b>${pct(sudah,os.length)}%</b> (${sudah} dari ${os.length} order sudah PO, ${belum} belum PO) • PO Selesai: <b>${selesai}</b> order • PO Sebagian: <b>${sebagian}</b> order • Baris PO diterima penuh: <b>${full}</b> • Classification: ACTIVE <b>${nAct}</b> baris • PURCHASE AS <b>${nPur}</b> baris • ETA ditampilkan dari PO ETA (BL), fallback PO Promise Date (BK), dilabeli ETA / Promise. SOH ditampilkan dari WHS.`;
}
// Brand terbanyak (dihitung per baris part).
// Material vs Non Material (per baris part), Temuan Harian (WO distinct
// per tanggal input), Top 10 Unit temuan terbanyak (WO distinct per unit).
function renderMatSplit(){
  const el=$("#matSplit"); if(!el) return;
  const lines=orders().flatMap(o=>o.lines);
  const non=lines.filter(l=>(l.mat||"").toUpperCase().includes("NON")).length;
  const mat=lines.filter(l=>/^\s*MATERIAL/i.test(l.mat||"")).length;
  const other=lines.length-mat-non;
  const row=(label,n,color)=>`<div class="brand-row"><div class="brand-name">${label}</div><div class="progress brand-bar"><i style="width:${pct(n,lines.length)}%;background:${color}"></i></div><div class="brand-num"><b>${n.toLocaleString("id-ID")}</b> baris • ${pct(n,lines.length)}%</div></div>`;
  el.innerHTML=row("Material",mat,"var(--blue)")+row("Non Material",non,"var(--amber)")+(other?row("Tanpa label",other,"var(--dim)"):"");
}
function renderDailyFinding(){
  const el=$("#dailyFinding"); if(!el) return;
  const byDay={};
  orders().flatMap(o=>o.lines).forEach(l=>{if(!l.date||!l.wo)return;(byDay[l.date]=byDay[l.date]||new Set()).add(l.wo);});
  const days=Object.keys(byDay).sort();
  if(!days.length){el.innerHTML=`<div class="note">Belum ada data temuan.</div>`;return;}
  const target=(DATA.meta||{}).targetDaily||13;
  const last=days[days.length-1], today=byDay[last].size;
  const recent=days.slice(-7).reverse();
  el.innerHTML=`<div class="brand-row"><div class="brand-name">Hari terakhir data: ${fmtDate(last)}</div><div class="brand-num" style="font-size:15px"><b style="font-size:22px;color:var(--text)">${today}</b> temuan • target harian ${target} • ${today>=target?"✅ tercapai":"⚠️ di bawah target"}</div></div>`
    +recent.map(d=>`<div class="ach-row"><div>${fmtDate(d)}</div><div class="pct">${byDay[d].size} temuan</div></div>`).join("");
}
function renderTopUnits(){
  const el=$("#topUnits"); if(!el) return;
  const by={};
  orders().flatMap(o=>o.lines).forEach(l=>{if(!l.wo)return;(by[l.unit||"—"]=by[l.unit||"—"]||new Set()).add(l.wo);});
  const top=Object.entries(by).sort((a,b)=>b[1].size-a[1].size).slice(0,10);
  const max=top.length?top[0][1].size:1;
  el.innerHTML=top.map(([u,s],i)=>`<div class="brand-row"><div class="brand-name">${i+1}. ${esc(u)}</div><div class="progress brand-bar"><i style="width:${Math.round(s.size/max*100)}%"></i></div><div class="brand-num"><b>${s.size}</b> temuan</div></div>`).join("")
    ||`<div class="note">Belum ada data temuan.</div>`;
}
function renderBrands(){
  const el=$("#brandTop"); if(!el) return;
  const lines=orders().flatMap(o=>o.lines);
  const by={};
  lines.forEach(l=>{
    const b=(l.brand||"").trim()||"—";
    (by[b]=by[b]||{lines:0,orders:new Set(),done:0}).lines++;
    by[b].orders.add(l.ir||l.unit);
    if(l.status==="Done Supply"||l.status==="Executed") by[b].done++;
  });
  const top=Object.entries(by).sort((a,b)=>b[1].lines-a[1].lines).slice(0,5);
  const max=top.length?top[0][1].lines:1;
  el.innerHTML=top.map(([b,v])=>`<div class="brand-row"><div class="brand-name">${esc(b)}</div><div class="progress brand-bar"><i style="width:${Math.round(v.lines/max*100)}%"></i></div><div class="brand-num"><b>${v.lines.toLocaleString("id-ID")}</b> baris • ${v.orders.size} order • ${pct(v.done,v.lines)}% Done</div></div>`).join("")
    ||`<div class="note">Belum ada data brand.</div>`;
}
function normPn(s){return String(s||"").toUpperCase().replace(/[^A-Z0-9]/g,"");}
// Cek Stok Gudang — data langsung dari sheet WHS (Total SOH). Cocokkan nomor
// part ATAU stock code, lalu bandingkan dengan kebutuhan di order berjalan.
function checkStock(){
  const box=$("#stockResult"); if(!box) return;
  const q=normPn($("#stockInput").value);
  if(q.length<2){box.innerHTML=`<div class="note">Ketik minimal 2 karakter, contoh: HP427</div>`;return;}
  const list=DATA.whs||[];
  if(!list.length){box.innerHTML=`<div class="note">Data WHS belum ada di data yang dimuat — upload ulang file Excel terbaru supaya stok gudang ikut tersimpan, lalu coba lagi.</div>`;return;}
  const hits=list.filter(w=>normPn(w.pn).includes(q)||normPn(w.code).includes(q)).slice(0,10);
  if(!hits.length){box.innerHTML=`<div class="note">Kode <b>${esc($("#stockInput").value.trim())}</b> tidak ditemukan di sheet WHS. Coba nomor part / stock code lain.</div>`;return;}
  const lines=orders().flatMap(o=>o.lines);
  box.innerHTML=hits.map(w=>{
    const used=lines.filter(l=>normPn(l.pn)===normPn(w.pn)||(w.code&&l.stock===w.code));
    const need=used.reduce((a,l)=>a+(l.qty||0),0);
    const done=used.filter(l=>l.status==="Done Supply"||l.status==="Executed").length;
    const stockOk=w.soh>=need;
    const useText=used.length?`Dipakai di <b>${used.length}</b> baris / <b>${new Set(used.map(l=>l.ir)).size}</b> order • total butuh <b>${need}</b> • ${done} baris sudah Done Supply • stok ${stockOk?"cukup":"kurang"}`:`Tidak dipakai di order manapun di data terakhir.`;
    return `<div class="part-card"><div class="part-head"><div><div class="part-pn">${esc(w.pn||w.code)}</div><div class="part-desc">${esc(w.name||"")}${w.desc?(" — "+esc(w.desc)):""}</div></div><span class="soh ${stockOk?"ok":"low"}">Total SOH: <b>${w.soh}</b></span></div>
    <div class="note">Stock Code: <b>${esc(w.code||"—")}</b> • ${esc(w.type||"—")} • ${esc(w.mfr||"—")} • ${esc(w.cls||"—")}${w.loc?(" • Lokasi: "+esc(w.loc)):""}<br>IN ${w.inQty} • ISSUED ${w.issued} • OUT ${w.outQty}</div>
    <div class="note" style="margin-top:6px">${useText}</div></div>`;
  }).join("")+(hits.length===10?`<div class="note">Menampilkan 10 hasil pertama — persempit kata kuncinya kalau terlalu banyak.</div>`:"");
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
    if(cl&&!o.lines.some(l=>cl==="tanpa"?!(l.class&&l.class!=="#REF!"):l.class===cl)) return false;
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
// Kalau PO belum muncul, tulis status RO order itu: semua status RO berbeda di baris-barisnya, atau "Belum ada RO" kalau semuanya kosong/"0".
function roSummary(o){const s=[...new Set(o.lines.map(l=>l.ro).filter(r=>r&&r!=="0"))];return s.length?s.join(", "):"Belum ada RO";}
function orderCard(o){
  const title=o.ir?("IR "+o.ir):("Finding — "+(o.wo?("WO "+o.wo):o.unit));
  return `<div class="order" data-key="${esc(o.key||o.ir||("WO:"+o.wo))}">
    <div class="top"><span class="ir">${esc(title)}</span>${pill(o.status)}</div>
    <div class="desc">${esc(o.desc||"")}</div>
    <div class="meta">Unit ${esc(o.unit)} • ${esc(o.model||"")} ${esc(o.brand||"")} • WO ${esc(o.wo||"—")} • ${fmtDate(o.date)} • Week ${esc(o.week||"—")} • ${o.done}/${o.totalLines} baris Done • ${o.progress}% • Nilai ${fmtRp(o.totalPrice)}</div>
    <div class="meta">${o.po?("PO "+esc(o.pos.join(", "))+" • Received "+o.poReceivedQty+"/"+o.poOrderQty):("Belum PO • RO: "+esc(roSummary(o)))}${o.etaDate?(" • "+esc(o.etaLabel||"ETA")+" "+fmtDate(o.etaDate)):""}</div>
  </div>`;
}
function showList(){$("#detailView").hidden=true;$("#listView").hidden=false;$("#dashboard").hidden=false;window.scrollTo(0,0);}
function showDetail(key){
  const o=orders().find(x=>(x.key||x.ir||("WO:"+x.wo))===key)||orders().find(x=>x.ir===key);
  if(!o) return;
  const steps=["Waiting RO","Waiting Supply","Partial Received","Done Supply"];
  const cur=steps.indexOf(o.status==="Sebagian Done"?"Partial Received":o.status);
  const stepIdx=o.status==="Done Supply"?3:(o.status==="Sebagian Done"?2:(o.status==="Waiting Supply"?1:0));
  const title=o.ir?("IR "+o.ir):("Finding — "+(o.wo?("WO "+o.wo):o.unit));
  let poText="Belum PO • RO: "+roSummary(o);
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
  const chips=[
    ["Classification",`<span class="dot ${cls==="ACTIVE"?"blue":cls==="PURCHASE AS"?"yellow":"grey"}"></span>${esc(cls)}`],
    // PURCHASE AS wajib tampil RO Status DAN PO (keduanya pasti ada kalau sudah PO). Selain PURCHASE AS: kalau sudah PO, chip RO disembunyikan; kalau belum PO, RO wajib tampil. PO selalu tampil.
    ...((hasPo&&l.class!=="PURCHASE AS")?[]:[["RO Status",`<span class="dot ${roDot(l.ro)}"></span>${esc(l.ro||"—")}`]]),
    ["PO",esc(l.po||"Belum PO")],
    ["Received",esc(recv)],
    ["Supplier",esc((!l.supplier||l.supplier==="0")?"—":l.supplier)],
    ["ETA / Promise",l.etaDate?esc(fmtDate(l.etaDate)+" ("+l.etaLabel+")"):"—"],
    ["SOH (WHS)",esc(l.soh??"—")],
  ];
  return `<div class="line">
    <div class="ltop"><div><span class="pn">${esc(l.pn)}</span> × ${esc(l.qty)}<div class="pd">${esc(l.pnDesc||"")}</div></div>${pill(l.status)}</div>
    <div class="info">${chips.map(c=>`<div class="infochip"><div class="l">${c[0]}</div><div class="v">${c[1]}</div></div>`).join("")}</div>
    <div class="reason">${esc(l.autoReason||"")}</div>
  </div>`;
}

/* --- Excel parsing + upload (shared logic, tested in Node) ---
 * Aturan yang dipakai (sama persis dengan data.json snapshot):
 * - MASTER DATA header baris 4; 14V header baris 5; WHS dari baris 3.
 * - SOH dari sheet WHS (Total SOH, join Stock Code), fallback ACT WHS,
 *   terakhir kolom SOH MASTER. PO "0" / RO "0" dianggap kosong.
 * - Join 14V dengan (IR, Stock Code), match pertama yang dipakai.
 * - Auto-status per baris (berurutan): CANCELLED kalau RO CANCELLED;
 *   Done Supply kalau PO Received >= PO Order (atau Outstanding 0),
 *   atau kalau CLASS=ACTIVE dan RO=STORES dan SOH WHS >= Qty;
 *   Executed kalau Done + Execution YES; Partial Received kalau
 *   0 < Received < Order; Waiting Supply kalau ada PO tapi Received 0;
 *   Waiting RO kalau belum ada PO; No Status kalau belum ada IR.
 *   PURCHASE AS tidak pernah Done via stok — wajib lewat PO.
 * - ETA = PO ETA (kolom BL 14V) kalau ada, kalau tidak PO Promise
 *   Date (BK), dilabeli ETA / Promise.
 * - Per order: status = baris paling tertinggal (Waiting RO paling
 *   tertinggal, lalu Waiting Supply, Partial Received, Done);
 *   Sebagian Done kalau sebagian baris Done; progress = baris Done /
 *   total baris. Order tanpa IR dikelompokkan per WO+Unit+DESC+date.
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
  let meta={title:"MONITORING DAILY INSPECTION | OPERATIONS CONTROL",year:2026,month:"November",week:44,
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
