import {analyze,SAMPLE,parseCSV,parseCSVReport,budgetStatus,CSV_TEMPLATE,CSV_TEMPLATES,INTEGRATIONS,slackAlertPreview} from '/engine.mjs';
const KEY='billshield.v1';
const load=()=>{try{return JSON.parse(localStorage.getItem(KEY))||{}}catch{return{}}};
const state=Object.assign({resources:SAMPLE,budget:10000,done:{},profile:{},theme:'light',visits:0},load());
state.visits=(state.visits||0)+1;
let serverUser=null,serverOnline=false;
// Server sync (v1.2.0): when logged in, the workspace lives server-side
// (Postgres/Blob/file — see Settings for which). localStorage stays as the
// offline cache, so the app still works with no account and no network.
const save=()=>{localStorage.setItem(KEY,JSON.stringify(state));
  if(serverUser){fetch('/api/workspace',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({resources:state.resources,budget:state.budget,done:state.done,profile:state.profile})}).catch(()=>{})}};
async function serverSync(){try{
  const me=await (await fetch('/api/auth/me')).json();serverUser=me.user||null;
  if(!serverUser)return;
  const w=await (await fetch('/api/workspace')).json();
  if(w.workspace){if(w.workspace.resources?.length)state.resources=w.workspace.resources;if(typeof w.workspace.budget==='number'&&w.workspace.budget)state.budget=w.workspace.budget;state.done=w.workspace.done||state.done;state.profile={...state.profile,...(w.workspace.profile||{})};serverOnline=true;localStorage.setItem(KEY,JSON.stringify(state))}
}catch{/* offline / not logged in — localStorage cache is the fallback */}}
serverSync().then(()=>{if(serverUser&&!sessionStorage.getItem('bs.synced')&&['dashboard','resources','recommendations','budgets','ai-costs','reports'].includes(page)){sessionStorage.setItem('bs.synced','1');location.reload()}});
save();
if(state.theme==='dark')document.documentElement.dataset.theme='dark';
const $=s=>document.querySelector(s);
const money=n=>'$'+Math.round(n).toLocaleString('en-US');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const result=()=>analyze(state.resources,{budget:state.budget});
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
  <p>${esc(f.why)}</p><p><strong>Fix:</strong> ${esc(f.fix)}</p>${f.also?.length?`<p class="muted">Also flagged: ${f.also.map(esc).join(', ')} — counted once, under the biggest saving above.</p>`:''}
  <p class="kpi" style="color:var(--lime)">${money(f.monthlySaving)}<small>/mo saved (estimate) · ${money(f.annualSaving)}/yr · current ${money(f.monthlyCost)}/mo</small></p>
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
  const show=(rep)=>{const r=result(),s=r.summary;$('#scanResult').innerHTML=`<p>✅ Scanned <strong>${s.resourceCount}</strong> resources · spend ${money(s.totalMonthly)}/mo · waste <strong style="color:var(--red)">${money(s.wasteMonthly)}/mo (${s.wastePct}%)</strong> · score ${s.score}/100</p>${rep?`<p class="muted">Detected provider: <strong>${esc(rep.provider)}</strong> · imported ${rep.imported} rows${rep.duplicates?` · ${rep.duplicates} duplicate(s) removed`:''}${rep.skipped?` · ${rep.skipped} skipped`:''}</p>${rep.warnings.length?`<p class="muted">⚠️ ${rep.warnings.map(esc).join('<br>')}</p>`:''}`:''}<p><a class="btn lime" href="/recommendations">See fix list</a> <a class="btn ghost" href="/dashboard">Dashboard</a></p>`};
  $('#runScan').onclick=()=>{const rep=parseCSVReport($('#csv').value);if(!rep.rows.length)return toast('Paste CSV with a header row first');state.resources=rep.rows;state.done={};save();show(rep);toast('Scan complete 🔍')};
  $('#loadSample').onclick=()=>{state.resources=SAMPLE;state.done={};save();show();toast('Sample cloud loaded')};
  $('#csvFile').onchange=e=>{const f=e.target.files[0];if(!f)return;f.text().then(t=>{$('#csv').value=t;$('#runScan').click()})};
  $('#dlTemplate').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([CSV_TEMPLATE],{type:'text/csv'}));a.download='billshield-template.csv';a.click()};
  document.querySelectorAll('[data-template]').forEach(b=>b.onclick=()=>{const k=b.dataset.template;const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([CSV_TEMPLATES[k]],{type:'text/csv'}));a.download=`billshield-template-${k}.csv`;a.click();toast(k.toUpperCase()+' template downloaded')});
  $('#addForm').onsubmit=e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.id='u'+Date.now();d.attached=true;d.tagged=true;d.owner='Me';state.resources=[...state.resources,d];save();show();toast('Resource added')};
}
if(page==='resources'){const render=q=>{const r=result();const rows=r.resources.filter(x=>JSON.stringify(x).toLowerCase().includes((q||'').toLowerCase()));
  $('#resTable').innerHTML=rows.length?`<table><tr><th>Name</th><th>Provider</th><th>Service</th><th>Env</th><th>Cost/mo</th><th>CPU</th><th>GPU</th><th>Owner</th><th></th></tr>${rows.map(x=>`<tr><td><strong>${esc(x.name)}</strong>${x.tagged?'':' <span class="tag high">untagged</span>'}</td><td>${esc(x.provider)}</td><td>${esc(x.service)}</td><td>${esc(x.env)}</td><td>${money(x.monthlyCost)}</td><td>${x.cpu??'—'}${x.cpu!==null?'%':''}</td><td>${x.gpu??'—'}${x.gpu!==null?'%':''}</td><td>${esc(x.owner)}</td><td><button class="btn ghost" data-del="${esc(x.id)}">Delete</button></td></tr>`).join('')}</table>`:'<div class="card empty">No resources match. <a href="/scan">Scan a bill</a></div>'};
  render('');$('#q').oninput=e=>render(e.target.value);
  document.addEventListener('click',e=>{const id=e.target.dataset?.del;if(id){state.resources=state.resources.filter(x=>x.id!==id);save();render($('#q').value);toast('Resource removed')}})}
if(page==='recommendations'){const r=result();$('#recs').innerHTML=r.findings.length?r.findings.map(findingCard).join(''):'<div class="card empty">🎉 No waste found in current scan.</div>'}
if(page==='budgets'){$('#budget').value=state.budget||'';
  const show=()=>{const r=result(),b=budgetStatus(r.summary.totalMonthly,state.budget),f=r.summary.forecast;
    $('#budgetOut').innerHTML=`<p class="kpi">${money(r.summary.totalMonthly)}<small> forecast / ${money(state.budget||0)} budget</small></p><div class="bar"><i style="width:${Math.min(100,b.pct||0)}%"></i></div><p>${b.state==='over'?'🔴':b.state==='warning'?'🟡':'🟢'} ${esc(b.message)}</p><p class="muted">After fixing all waste: ${money(r.summary.optimizedMonthly)}/mo.</p>
    <h3>3-month forecast (5% monthly growth)</h3><table><tr><th>Month</th><th>Projected</th><th>If waste fixed</th><th>% of budget</th><th></th></tr>${f.months.map(m=>`<tr><td>Month ${m.month}</td><td>${money(m.projected)}</td><td>${money(m.optimized)}</td><td>${m.pctOfBudget??'—'}%</td><td>${m.breach?'🔴 breach':''}</td></tr>`).join('')}</table><p class="muted">${esc(f.message)}</p>`;
    const prev=slackAlertPreview(r,state.budget);
    $('#slackPreview').innerHTML=`<h3>Slack alert preview</h3><pre class="slack">${esc(prev.text)}</pre><p class="muted">Channel ${esc(prev.channel)} · sent when forecast hits 80% or 100% of budget, or a critical GPU finding appears — once a Slack webhook is saved on the <a href="/integrations">Integrations</a> page. Without a webhook this is a preview only; nothing is sent.</p>`};
  show();$('#saveBudget').onclick=()=>{state.budget=Number($('#budget').value)||0;save();show();toast('Guardrail saved 🛡️')}}
if(page==='ai-costs'){const r=result();const ai=r.resources.filter(x=>x.gpu!==null||/gpu|inference|ai|ml/i.test(x.service));
  const aiFind=r.findings.filter(f=>/gpu/i.test(f.type+f.service));
  const gpuWasteById={};aiFind.forEach(f=>gpuWasteById[f.resourceId]=(gpuWasteById[f.resourceId]||0)+f.monthlySaving);
  $('#aiCosts').innerHTML=`<div class="grid"><div class="card"><p class="muted">AI/GPU spend</p><div class="kpi">${money(r.summary.gpu.spend)}<small>/mo</small></div><p>${r.summary.gpu.count} AI/GPU resources · ${Math.round(r.summary.gpu.spend/Math.max(1,r.summary.totalMonthly)*100)}% of total spend</p></div>
  <div class="card"><p class="muted">AI/GPU waste</p><div class="kpi" style="color:var(--red)">${money(r.summary.gpu.wasteMonthly)}<small>/mo</small></div><p>Idle GPUs + forgotten endpoints</p></div>
  <div class="card"><p class="muted">AI/GPU annual waste</p><div class="kpi" style="color:var(--red)">${money(r.summary.gpu.wasteMonthly*12)}<small>/yr</small></div><p>Fix the findings below to reclaim it</p></div></div>
  <div class="card"><h3>Every AI/GPU resource</h3><table><tr><th>Resource</th><th>Provider</th><th>GPU util.</th><th>Cost/mo</th><th>Waste/mo</th><th>Verdict</th></tr>${ai.map(x=>`<tr><td><strong>${esc(x.name)}</strong></td><td>${esc(x.provider)}</td><td>${x.gpu??'—'}${x.gpu!==null?'%':''}</td><td>${money(x.monthlyCost)}</td><td>${money(gpuWasteById[x.id]||0)}</td><td>${x.gpu!==null&&x.gpu<10?'🔴 idle — scale to zero':x.gpu!==null&&x.gpu<40?'🟡 under-used':'🟢 healthy'}</td></tr>`).join('')||'<tr><td colspan="6">No AI/GPU resources in the current scan.</td></tr>'}</table></div>
  ${aiFind.map(findingCard).join('')||'<div class="card empty">No idle GPU waste found. 🎉</div>'}
  <div class="card"><h3>AI cost rules</h3><p>• GPU under 10% utilisation = critical.<br>• Scale inference to zero when idle.<br>• Delete old model endpoints (v1, v2…) after each launch.<br>• Tag every AI experiment with owner + expiry date.</p></div>`}
if(page==='reports'){const r=result(),s=r.summary;
  $('#report').innerHTML=`<div class="card"><h2>Cloud waste report</h2><p>Spend ${money(s.totalMonthly)}/mo · waste ${money(s.wasteMonthly)}/mo (${s.wastePct}%) · score ${s.score}/100 (${s.grade}) · annual waste ${money(s.wasteAnnual)}</p>
  <table><tr><th>Resource</th><th>Finding</th><th>Priority</th><th>Saving/mo</th><th>Status</th></tr>${r.findings.map(f=>`<tr><td>${esc(f.resource)}</td><td>${esc(f.type)}</td><td><span class="tag ${f.priority}">${f.priority}</span></td><td>${money(f.monthlySaving)}</td><td>${state.done[f.id]?'done':'open'}</td></tr>`).join('')}</table></div>`;
  $('#exportCsv').onclick=()=>{const csv='resource,finding,priority,monthlySaving,annualSaving,status\n'+r.findings.map(f=>[f.resource,f.type,f.priority,f.monthlySaving,f.annualSaving,state.done[f.id]?'done':'open'].join(',')).join('\n');
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='billshield-findings.csv';a.click()}
  const dl=(name,text,type)=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;a.click()};
  $('#exportJson').onclick=()=>dl('billshield-report.json',JSON.stringify({generatedAt:new Date().toISOString(),summary:s,findings:r.findings.map(f=>({...f,status:state.done[f.id]?'done':'open'}))},null,2),'application/json');
  $('#exportMd').onclick=()=>{const md=['# BillShield waste report','',`Generated ${new Date().toISOString().slice(0,10)} · Spend ${money(s.totalMonthly)}/mo · Waste ${money(s.wasteMonthly)}/mo (${s.wastePct}%) · Score ${s.score}/100 (${s.grade}) · Annual waste ${money(s.wasteAnnual)}`,'','| Resource | Finding | Priority | Saving/mo | Fix |','|---|---|---|---|---|',...r.findings.map(f=>`| ${f.resource} | ${f.type} | ${f.priority} | ${money(f.monthlySaving)} | ${f.fix} |`)].join('\n');dl('billshield-report.md',md,'text/markdown')}};
if(page==='notifications'){$('#notifs').innerHTML=ns.length?ns.map(n=>`<div class="card"><h3>${n.icon} ${esc(n.title)}</h3><p>${esc(n.body)}</p><a class="btn ghost" href="${n.href}">Open</a></div>`).join(''):'<div class="card empty">🎉 All clear. No budget or waste alerts.</div>'}
if(page==='settings'){$('#themeBtn').onclick=()=>{state.theme=state.theme==='dark'?'light':'dark';save();location.reload()};
  $('#clearData').onclick=()=>{if(confirm('Delete all BillShield local data?')){localStorage.removeItem(KEY);toast('Deleted');setTimeout(()=>location.href='/',600)}};
  $('#exportData').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));a.download='billshield-data.json';a.click()};
  // Real account (v1.2.0): server-side login; workspace syncs across devices.
  const acct=$('#accountBox');
  const renderAcct=async()=>{if(!acct)return;
    const me=await (await fetch('/api/auth/me')).json();
    const h=await (await fetch('/api/health')).json();
    const st=$('#storageBox');if(st)st.innerHTML=`<p><strong>Server storage:</strong> ${esc(h.persistence.kind)} ${h.persistence.ephemeral?'· <span style="color:var(--red)">ephemeral on this deployment</span>':'· durable'}<br><span class="muted">${esc(h.persistence.note)}</span></p><p class="muted">Cloud credentials configured on the server: AWS ${h.cloud.aws?'✓':'—'} · Azure ${h.cloud.azure?'✓':'—'} · GCP ${h.cloud.gcp?'✓':'—'} (env vars only — never from this browser).</p>`;
    acct.innerHTML=me.user?`<p>Logged in as <strong>${esc(me.user.name)}</strong> (${esc(me.user.email)}) — your scans, budget and fix progress sync to the server.</p><button class="btn ghost" id="logoutBtn">Log out</button>`
    :`<p class="muted">No account yet — data stays on this device only. Create an account to sync across devices and keep scans server-side.</p>
    <p><input id="aEmail" type="email" placeholder="Email" autocomplete="email" style="margin:2px"> <input id="aPass" type="password" placeholder="Password (8+ characters)" autocomplete="current-password" style="margin:2px"> <input id="aName" type="text" placeholder="Name (optional)" style="margin:2px"></p>
    <p><button class="btn" id="loginBtn">Log in</button> <button class="btn ghost" id="signupBtn">Create account</button></p><p id="authMsg" class="muted"></p>`;
    const post=async(path,body)=>{const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();if(!r.ok){const m=$('#authMsg');if(m)m.textContent=j.error||'Something went wrong.';return false}return true};
    $('#loginBtn')?.addEventListener('click',async()=>{if(await post('/api/auth/login',{email:$('#aEmail').value,password:$('#aPass').value})){toast('Logged in');location.reload()}});
    $('#signupBtn')?.addEventListener('click',async()=>{if(await post('/api/auth/signup',{email:$('#aEmail').value,password:$('#aPass').value,name:$('#aName').value})){toast('Account created');location.reload()}});
    $('#logoutBtn')?.addEventListener('click',async()=>{await fetch('/api/auth/logout',{method:'POST'});sessionStorage.removeItem('bs.synced');location.reload()});
  };
  renderAcct();}
if(page==='profile'){$('#pname').value=state.profile.name||'';$('#pteam').value=state.profile.team||'';
  $('#saveProfile').onclick=()=>{state.profile={name:$('#pname').value,team:$('#pteam').value};save();toast('Profile saved')}}
if(page==='integrations'){
  // Real integrations (v1.2.0): statuses come from the server. Cloud connect
  // verifies read-only credentials held as server env vars; Sync pulls live
  // billing data into your workspace. Nothing here is a demo toggle.
  const render=async()=>{const r=await (await fetch('/api/integrations')).json();const list=r.integrations||[];
    $('#integList').innerHTML=list.map(i=>{const st=i.status||'needs-credentials';
      const badge=st==='live'?'<span class="tag done">● live</span>':st==='configured'?'<span class="tag">● credentials set — not synced yet</span>':'<span class="tag high">● needs credentials</span>';
      return `<div class="card"><h3>${i.icon} ${esc(i.name)} ${badge}</h3><p>${esc(i.desc)}</p><p class="muted">${esc(i.setup)}</p>
      ${i.missing?.length?`<p class="muted">Missing server env vars: <code>${i.missing.map(esc).join(', ')}</code></p>`:''}
      ${i.lastSyncAt?`<p class="muted">Last sync: ${esc(i.lastSyncAt)} · ${i.lastSyncRows??0} cost rows</p>`:''}
      ${i.lastError?`<p class="muted" style="color:var(--red)">${esc(i.lastError)}</p>`:''}
      ${i.kind==='cloud'?`<button class="btn" data-sync="${i.id}">Sync live costs</button> <button class="btn ghost" data-verify="${i.id}">Verify connection</button>`:''}
      ${i.id==='slack'?`<p><input id="slackUrl" type="url" placeholder="https://hooks.slack.com/services/…" style="width:min(420px,100%)" value=""></p><button class="btn" data-save-slack="1">Save webhook</button> <button class="btn ghost" data-testalert="slack">Send test alert</button>`:''}
      <p id="msg-${i.id}" class="muted"></p></div>`}).join('')};
  render();
  $('#integList').addEventListener('click',async e=>{
    const syncId=e.target.dataset?.sync, verifyId=e.target.dataset?.verify;
    const say=(id,m)=>{const el=document.querySelector('#msg-'+id);if(el)el.textContent=m};
    if(syncId){say(syncId,'Syncing live billing data…');
      const r=await fetch('/api/integrations/'+syncId+'/sync',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
      const j=await r.json();
      if(!r.ok){say(syncId,j.error||j.detail||'Sync failed.');toast(j.error||'Sync needs login / credentials');}
      else{say(syncId,`Live sync done — ${j.rows} cost rows from ${j.provider}.`);toast('Live costs synced — see Dashboard');setTimeout(()=>location.href='/dashboard',900)}
      render();return}
    if(verifyId){say(verifyId,'Verifying read-only credentials…');
      const r=await fetch('/api/integrations/'+verifyId+'/connect',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
      const j=await r.json();say(verifyId,j.detail||j.error||'');toast(j.ok?'Verified live':'Not connected');render();return}
    if(e.target.dataset?.saveSlack){const url=document.querySelector('#slackUrl')?.value||'';
      const r=await fetch('/api/integrations/slack/connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({webhookUrl:url})});
      const j=await r.json();say('slack',j.detail||j.error||'');toast(j.ok?'Slack webhook saved':'Check the webhook URL');render();return}
    if(e.target.dataset?.testalert){const prev=slackAlertPreview(result(),state.budget);
      const r=await fetch('/api/integrations/slack/test-alert',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({resources:state.resources,budget:state.budget})});
      const j=await r.json();
      $('#slackTest').innerHTML=`<div class="card"><h3>Slack test alert ${j.sent?'— sent for real ✓':'— preview only'}</h3><pre class="slack">${esc((j.preview||prev).text)}</pre><p class="muted">${esc(j.note||j.error||('Channel '+prev.channel))}</p></div>`;
      toast(j.sent?'Test alert sent to Slack':'Preview only — save a webhook to send');}});
}
// Onboarding tour — first visit only, restartable from Help.
const TOUR=[{title:'Welcome to BillShield',body:'In 60 seconds: scan a bill, see the waste, fix the biggest saving first.'},{title:'1 · Scan your bill',body:'Paste or upload a CSV from AWS, Azure or GCP — or load the sample cloud. No credentials needed. Or log in and sync live costs from Integrations.',href:'/scan'},{title:'2 · Fix by money saved',body:'Every finding is ranked by monthly saving, with a plain-language fix and a done tracker.',href:'/recommendations'},{title:'3 · Set a guardrail',body:'Set a monthly budget. BillShield warns at 80% and 100% of forecast — before bill shock.',href:'/budgets'},{title:'Done — you are protected',body:'Check the AI/GPU view for idle GPUs, and export a report to share with your team.',href:'/dashboard'}];
function startTour(step=0){let host=$('#tour');if(!host){host=document.createElement('div');host.id='tour';document.body.appendChild(host)}
  if(step>=TOUR.length){localStorage.setItem('billshield.tourDone','1');host.innerHTML='';return}
  const t=TOUR[step];
  host.innerHTML=`<div class="tour" role="dialog" aria-label="Onboarding tour"><div class="tourcard"><p class="muted">Step ${step+1} of ${TOUR.length}</p><h3>${esc(t.title)}</h3><p>${esc(t.body)}</p>
  <p><button class="btn" id="tourNext">${step===TOUR.length-1?'Finish':'Next'}</button> <button class="btn ghost" id="tourSkip">Skip tour</button></p></div></div>`;
  $('#tourNext').onclick=()=>{if(t.href&&step<TOUR.length-1){location.href=t.href;localStorage.setItem('billshield.tourStep',String(step+1))}else startTour(step+1)};
  $('#tourSkip').onclick=()=>{localStorage.setItem('billshield.tourDone','1');$('#tour').innerHTML='';toast('Tour skipped — restart it from Help anytime')}}
const savedStep=Number(localStorage.getItem('billshield.tourStep')||0);
if(!localStorage.getItem('billshield.tourDone')&&savedStep<TOUR.length){localStorage.removeItem('billshield.tourStep');setTimeout(()=>startTour(savedStep),1200)}
if(page==='help'){$('#tourBtn').onclick=()=>{localStorage.removeItem('billshield.tourDone');startTour(0)}}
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
