/* Monitoring Daily Inspection — VIEW-ONLY static site. Data: data.json (snapshot Excel 30 Nov 2026). */
let DATA=null, monthFilter="all", stageFilter="";
const $=s=>document.querySelector(s);
const fmtRp=n=>new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:0}).format(n||0);
const fmtDate=s=>{if(!s)return "—";const d=new Date(s+"T00:00:00");if(isNaN(d))return s;return d.toLocaleDateString("id-ID",{day:"numeric",month:"short",year:"numeric"});};
const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const pill=s=>`<span class="pill st-${esc(String(s).replace(/ /g,""))}">${esc(s)}</span>`;
const roDot=ro=>({"FINALIZED":"green","STORES":"blue","PURCHASING":"yellow","CANCELLED":"red"}[ro]||"grey");
const pct=(a,b)=>b?Math.round(a/b*100):0;

fetch("data.json").then(r=>r.json()).then(d=>{DATA=d;init();}).catch(e=>{$("#units").innerHTML=`<div class="empty">Gagal memuat data.json: ${esc(e.message)}</div>`;});

function init(){
  $("#lastUpdate").textContent="Terakhir update: 30 Nov 2026 • "+DATA.meta.rows.toLocaleString("id-ID")+" baris • "+DATA.meta.orders+" order";
  renderKpis(); renderPipe(); renderAchievement(); renderPoSummary(); fillUnitSel();
  ["q","unitSel","poSel","statusSel","classSel"].forEach(id=>$("#"+id).addEventListener("input",renderUnits));
  $("#backBtn").addEventListener("click",showList);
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
    ["Nilai Outstanding","Rp "+(outstanding/1e6).toFixed(1)+" jt","dari total Rp "+(os.reduce((a,o)=>a+o.totalPrice,0)/1e9).toFixed(1)+" M"],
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
    return `<details class="card unit" open>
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
