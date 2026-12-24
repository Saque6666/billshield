import {analyze,SAMPLE,parseCSV,budgetStatus,CSV_TEMPLATE} from '/engine.mjs';
const KEY='billshield.v1';
const load=()=>{try{return JSON.parse(localStorage.getItem(KEY))||{}}catch{return{}}};
const state=Object.assign({resources:SAMPLE,budget:10000,done:{},profile:{},theme:'light',visits:0},load());
state.visits=(state.visits||0)+1;
const save=()=>localStorage.setItem(KEY,JSON.stringify(state));
save();
if(state.theme==='dark')document.documentElement.dataset.theme='dark';
const $=s=>document.querySelector(s);
const money=n=>'$'+Math.round(n).toLocaleString('en-US');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const result=()=>analyze(state.resources);
const toast=m=>{const t=document.createElement('div');t.className='toast';t.textContent=m;document.body.appendChild(t);setTimeout(()=>t.remove(),3200)};
// notifications
function notifs(){const r=result(),b=budgetStatus(r.summary.totalMonthly,state.budget),out=[];
  if(b.state==='over')out.push({icon:'🔴',title:'Bill shock risk',body:b.message,href:'/budgets'});
  else if(b.state==='warning')out.push({icon:'🟡',title:'Approaching budget',body:b.message,href:'/budgets'});
  r.findings.filter(f=>f.priority==='critical').slice(0,5).forEach(f=>out.push({icon:'🚨',title:f.type+': '+f.resource,body:'Save '+money(f.monthlySaving)+'/mo — '+f.why,href:'/recommendations'}));
  if(r.summary.untagged)out.push({icon:'🏷️',title:r.summary.untagged+' untagged resources',body:'No owner means nobody feels the bill.',href:'/resources'});
  return out}
const badge=$('#bellBadge');const ns=notifs();
if(badge&&ns.length){badge.hidden=false;badge.textContent=ns.length}
$('#bell')?.addEventListener('click',()=>location.href='/notifications');
const page=document.body.dataset.page;
function findingCard(f){const done=state.done[f.id];
  return `<div class="card"><span class="tag ${f.priority}">${f.priority}</span> <span class="tag">${esc(f.type)}</span> ${done?'<span class="tag done">done ✓</span>':''}
  <h3>${esc(f.resource)} <span class="muted">· ${esc(f.provider)} ${esc(f.service)} · ${esc(f.env)} · owner ${esc(f.owner)}</span></h3>
  <p>${esc(f.why)}</p><p><strong>Fix:</strong> ${esc(f.fix)}</p>
  <p class="kpi" style="color:var(--lime)">${money(f.monthlySaving)}<small>/mo saved · ${money(f.annualSaving)}/yr · current ${money(f.monthlyCost)}/mo</small></p>
  <button class="btn ${done?'ghost':'lime'}" data-done="${esc(f.id)}">${done?'Reopen':'Mark done'}</button></div>`}
document.addEventListener('click',e=>{const id=e.target.dataset?.done;if(id){state.done[id]=!state.done[id];save();toast(state.done[id]?'Fix marked done — savings realised 🎉':'Reopened');setTimeout(()=>location.reload(),600)}});
if(page==='dashboard'){const r=result(),s=r.summary,b=budgetStatus(s.totalMonthly,state.budget);
  const realised=r.findings.filter(f=>state.done[f.id]).reduce((a,f)=>a+f.monthlySaving,0);
  $('#dash').innerHTML=`<div class="grid">
  <div class="card"><p class="muted">Waste score</p><div class="score">${s.score}<small style="font-size:1.2rem">/100 · grade ${s.grade}</small></div><div class="bar"><i style="width:${s.score}%"></i></div><p class="muted">${s.wastePct}% of spend estimated wasted (industry avg ~29%)</p></div>
  <div class="card"><p class="muted">Monthly cloud spend</p><div class="kpi">${money(s.totalMonthly)}</div><p>${s.resourceCount} resources · forecast ${money(s.forecastMonthly)}/mo</p><p>${b.state==='over'?'🔴':b.state==='warning'?'🟡':'🟢'} ${esc(b.message)}</p></div>
  <div class="card"><p class="muted">Waste found</p><div class="kpi" style="color:var(--red)">${money(s.wasteMonthly)}<small>/mo</small></div><p>${money(s.wasteAnnual)}/yr · optimised bill ${money(s.optimizedMonthly)}/mo</p></div>
  <div class="card"><p class="muted">Savings realised</p><div class="kpi" style="color:var(--lime)">${money(realised)}<small>/mo</small></div><p>${s.critical} critical findings · ${s.untagged} untagged</p></div></div>
  <h2>Top fixes by money saved</h2>${r.findings.slice(0,3).map(findingCard).join('')||'<div class="card empty">🎉 No waste found. Scan a real bill to check.</div>'}
  <p><a class="btn" href="/recommendations">See all ${r.findings.length} recommendations</a> <a class="btn ghost" href="/scan">Scan a new bill</a></p>
  <div class="card"><h3>Spend by provider</h3>${Object.entries(r.byProvider).map(([k,v])=>`<p>${esc(k)} — <strong>${money(v)}/mo</strong></p><div class="bar"><i style="width:${Math.round(v/s.totalMonthly*100)}%"></i></div>`).join('')}</div>`}
if(page==='scan'){
  const show=()=>{const r=result(),s=r.summary;$('#scanResult').innerHTML=`<p>✅ Scanned <strong>${s.resourceCount}</strong> resources · spend ${money(s.totalMonthly)}/mo · waste <strong style="color:var(--red)">${money(s.wasteMonthly)}/mo (${s.wastePct}%)</strong> · score ${s.score}/100</p><p><a class="btn lime" href="/recommendations">See fix list</a> <a class="btn ghost" href="/dashboard">Dashboard</a></p>`};
  $('#runScan').onclick=()=>{const rows=parseCSV($('#csv').value);if(!rows.length)return toast('Paste CSV with a header row first');state.resources=rows;state.done={};save();show();toast('Scan complete 🔍')};
  $('#loadSample').onclick=()=>{state.resources=SAMPLE;state.done={};save();show();toast('Sample cloud loaded')};
  $('#csvFile').onchange=e=>{const f=e.target.files[0];if(!f)return;f.text().then(t=>{$('#csv').value=t;$('#runScan').click()})};
  $('#dlTemplate').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([CSV_TEMPLATE],{type:'text/csv'}));a.download='billshield-template.csv';a.click()};
  $('#addForm').onsubmit=e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.id='u'+Date.now();d.attached=true;d.tagged=true;d.owner='Me';state.resources=[...state.resources,d];save();show();toast('Resource added')};
}
if(page==='resources'){const render=q=>{const r=result();const rows=r.resources.filter(x=>JSON.stringify(x).toLowerCase().includes((q||'').toLowerCase()));
  $('#resTable').innerHTML=rows.length?`<table><tr><th>Name</th><th>Provider</th><th>Service</th><th>Env</th><th>Cost/mo</th><th>CPU</th><th>GPU</th><th>Owner</th><th></th></tr>${rows.map(x=>`<tr><td><strong>${esc(x.name)}</strong>${x.tagged?'':' <span class="tag high">untagged</span>'}</td><td>${esc(x.provider)}</td><td>${esc(x.service)}</td><td>${esc(x.env)}</td><td>${money(x.monthlyCost)}</td><td>${x.cpu??'—'}${x.cpu!==null?'%':''}</td><td>${x.gpu??'—'}${x.gpu!==null?'%':''}</td><td>${esc(x.owner)}</td><td><button class="btn ghost" data-del="${esc(x.id)}">Delete</button></td></tr>`).join('')}</table>`:'<div class="card empty">No resources match. <a href="/scan">Scan a bill</a></div>'};
  render('');$('#q').oninput=e=>render(e.target.value);
  document.addEventListener('click',e=>{const id=e.target.dataset?.del;if(id){state.resources=state.resources.filter(x=>x.id!==id);save();render($('#q').value);toast('Resource removed')}})}
if(page==='recommendations'){const r=result();$('#recs').innerHTML=r.findings.length?r.findings.map(findingCard).join(''):'<div class="card empty">🎉 No waste found in current scan.</div>'}
if(page==='budgets'){$('#budget').value=state.budget||'';
  const show=()=>{const r=result(),b=budgetStatus(r.summary.totalMonthly,state.budget);
    $('#budgetOut').innerHTML=`<p class="kpi">${money(r.summary.totalMonthly)}<small> forecast / ${money(state.budget||0)} budget</small></p><div class="bar"><i style="width:${Math.min(100,b.pct||0)}%"></i></div><p>${b.state==='over'?'🔴':b.state==='warning'?'🟡':'🟢'} ${esc(b.message)}</p><p class="muted">After fixing all waste: ${money(r.summary.optimizedMonthly)}/mo.</p>`};
  show();$('#saveBudget').onclick=()=>{state.budget=Number($('#budget').value)||0;save();show();toast('Guardrail saved 🛡️')}}
if(page==='ai-costs'){const r=result();const ai=r.resources.filter(x=>x.gpu!==null||/gpu|inference|ai|ml/i.test(x.service));
  const aiFind=r.findings.filter(f=>/gpu/i.test(f.type+f.service));
  $('#aiCosts').innerHTML=`<div class="grid"><div class="card"><p class="muted">AI/GPU spend</p><div class="kpi">${money(ai.reduce((a,x)=>a+x.monthlyCost,0))}<small>/mo</small></div><p>${ai.length} AI/GPU resources</p></div>
  <div class="card"><p class="muted">AI/GPU waste</p><div class="kpi" style="color:var(--red)">${money(aiFind.reduce((a,f)=>a+f.monthlySaving,0))}<small>/mo</small></div><p>Idle GPUs + forgotten endpoints</p></div></div>
  ${aiFind.map(findingCard).join('')||'<div class="card empty">No idle GPU waste found. 🎉</div>'}
  <div class="card"><h3>AI cost rules</h3><p>• GPU under 10% utilisation = critical.<br>• Scale inference to zero when idle.<br>• Delete old model endpoints (v1, v2…) after each launch.<br>• Tag every AI experiment with owner + expiry date.</p></div>`}
if(page==='reports'){const r=result(),s=r.summary;
  $('#report').innerHTML=`<div class="card"><h2>Cloud waste report</h2><p>Spend ${money(s.totalMonthly)}/mo · waste ${money(s.wasteMonthly)}/mo (${s.wastePct}%) · score ${s.score}/100 (${s.grade}) · annual waste ${money(s.wasteAnnual)}</p>
  <table><tr><th>Resource</th><th>Finding</th><th>Priority</th><th>Saving/mo</th><th>Status</th></tr>${r.findings.map(f=>`<tr><td>${esc(f.resource)}</td><td>${esc(f.type)}</td><td><span class="tag ${f.priority}">${f.priority}</span></td><td>${money(f.monthlySaving)}</td><td>${state.done[f.id]?'done':'open'}</td></tr>`).join('')}</table></div>`;
  $('#exportCsv').onclick=()=>{const csv='resource,finding,priority,monthlySaving,annualSaving,status\n'+r.findings.map(f=>[f.resource,f.type,f.priority,f.monthlySaving,f.annualSaving,state.done[f.id]?'done':'open'].join(',')).join('\n');
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='billshield-findings.csv';a.click()}}
if(page==='notifications'){$('#notifs').innerHTML=ns.length?ns.map(n=>`<div class="card"><h3>${n.icon} ${esc(n.title)}</h3><p>${esc(n.body)}</p><a class="btn ghost" href="${n.href}">Open</a></div>`).join(''):'<div class="card empty">🎉 All clear. No budget or waste alerts.</div>'}
if(page==='settings'){$('#themeBtn').onclick=()=>{state.theme=state.theme==='dark'?'light':'dark';save();location.reload()};
  $('#clearData').onclick=()=>{if(confirm('Delete all BillShield local data?')){localStorage.removeItem(KEY);toast('Deleted');setTimeout(()=>location.href='/',600)}};
  $('#exportData').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));a.download='billshield-data.json';a.click()}}
if(page==='profile'){$('#pname').value=state.profile.name||'';$('#pteam').value=state.profile.team||'';
  $('#saveProfile').onclick=()=>{state.profile={name:$('#pname').value,team:$('#pteam').value};save();toast('Profile saved')}}
// install popup
let deferred=null;const standalone=matchMedia('(display-mode: standalone)').matches;
addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferred=e;maybePop()});
addEventListener('appinstalled',()=>{localStorage.setItem('billshield.installed','1');$('#installPop').innerHTML='';toast('BillShield installed 🎉')});
function maybePop(){if(standalone||page==='install'||localStorage.getItem('billshield.installed'))return;
  const cool=Number(localStorage.getItem('billshield.installCooldown')||0);if(Date.now()<cool)return;
  if(state.visits<2&&page!=='dashboard')return;
  const ios=/iphone|ipad|ipod/i.test(navigator.userAgent);
  $('#installPop').innerHTML=`<div class="installpop" role="dialog" aria-label="Install BillShield"><strong>📲 Install BillShield</strong>
  <p class="muted">${ios?'Tap Share → Add to Home Screen to install.':'Install for offline dashboard and one-tap bill checks.'}</p>
  ${ios?'':'<button class="btn" id="popInstall">Install</button>'} <button class="btn ghost" id="popLater">Later</button></div>`;
  $('#popInstall')?.addEventListener('click',async()=>{if(deferred){deferred.prompt();await deferred.userChoice;deferred=null}$('#installPop').innerHTML=''});
  $('#popLater').onclick=()=>{localStorage.setItem('billshield.installCooldown',String(Date.now()+14*864e5));$('#installPop').innerHTML=''}}
setTimeout(maybePop,4000);
$('#installBtn')?.addEventListener('click',async()=>{if(deferred){deferred.prompt();await deferred.userChoice}else{$('#installState').textContent=standalone?'✓ App installed':'Use browser menu → Install app / Add to Home Screen.'}});
if($('#installState')&&standalone)$('#installState').textContent='✓ App installed';
if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});
