/* Monitoring Daily Order BSE — public site, view-only.
 * Data: data.json snapshot (DAILY_MASTER P1 + 14V + SOH WHS).
 * Aturan (sama persis dengan artifact Muse Monitoring Daily Order BSE):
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
