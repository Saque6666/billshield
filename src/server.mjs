// BillShield server v1.2.0 — real auth + server-side persistence + live cloud sync.
// Credit: SAQUE. Zero-dependency Node http server (plus `pg` only when
// DATABASE_URL is set — see src/store.mjs). Static PWA + JSON API.
// Persistence: Postgres (DATABASE_URL) > Vercel Blob (BLOB_READ_WRITE_TOKEN)
// > local JSON file. Without Postgres/Blob on serverless the file backend is
// ephemeral — /api/health says so honestly (persistence:'ephemeral').
import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {analyze,SAMPLE,parseCSV,parseCSVReport,budgetStatus,forecast,slackAlertPreview} from './engine.mjs';
import {listIntegrations,getAdapter,testAlert,saveSlackWebhook} from './adapters/index.mjs';
import {getStore} from './store.mjs';
import {signup,login,logout,userFromRequest,sessionCookie,clearSessionCookie,publicUser,parseSessionCookie} from './auth.mjs';
import {cloudStatus} from './cloud.mjs';
import {remediate} from './cloud.mjs';
const VERSION='1.2.0';
const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','public');
const ROUTES={'/':'index.html','/dashboard':'views/dashboard.html','/scan':'views/scan.html','/resources':'views/resources.html','/recommendations':'views/recommendations.html','/budgets':'views/budgets.html','/ai-costs':'views/ai-costs.html','/reports':'views/reports.html','/integrations':'views/integrations.html','/settings':'views/settings.html','/profile':'views/profile.html','/notifications':'views/notifications.html','/about':'views/about.html','/privacy':'views/privacy.html','/terms':'views/terms.html','/contact':'views/contact.html','/help':'views/help.html','/install':'views/install.html','/offline':'views/offline.html'};
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon'};
const send=(res,code,type,body,extra={})=>{res.writeHead(code,{'Content-Type':type,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...extra});res.end(body)};
const json=(res,code,obj,extra)=>send(res,code,'application/json',JSON.stringify(obj),extra);
const readBody=(req,cb)=>{let b='';req.on('data',c=>{b+=c;if(b.length>2e6)req.destroy()});req.on('end',()=>{try{cb(JSON.parse(b||'{}'))}catch{cb(null)}})};
const store=()=>getStore();
async function currentUser(req){try{return await userFromRequest(store(),req)}catch{return null}}
async function workspaceFor(req){const u=await currentUser(req);if(!u)return null;return{user:u,ws:await store().getWorkspace(u.id)}}
const needAuth=async(req,res)=>{const w=await workspaceFor(req);if(!w){json(res,401,{error:'Login required — create an account on the Settings page first.'});return null}return w};

export const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://x');const p=url.pathname;
  const done=(fn)=>{Promise.resolve(fn()).catch(e=>{console.error(e);if(!res.writableEnded)json(res,500,{error:'Server error: '+e.message})})};

  if(p==='/api/health')return done(async()=>{
    let persistence={kind:'unknown',ephemeral:true};
    try{persistence=store().info()}catch(e){persistence={kind:'unavailable',ephemeral:true,error:e.message}}
    const cloud=cloudStatus();
    json(res,200,{ok:true,service:'billshield',version:VERSION,pwa:true,auth:true,
      persistence:{kind:persistence.kind,ephemeral:persistence.ephemeral,location:persistence.location,
        note:persistence.ephemeral?'Server-side data on this deployment is EPHEMERAL (no Postgres/Blob backend wired). Connect the billshield-data Blob store or set DATABASE_URL to make accounts and scans durable.':'Server-side data is durable via '+persistence.kind+'.'},
      cloud:{aws:cloud.aws.configured,azure:cloud.azure.configured,gcp:cloud.gcp.configured,
        note:'true = read-only credentials present as server env vars. Credentials are never accepted from the browser.'}});
  });
  if(p==='/api/sample')return json(res,200,{resources:SAMPLE,...analyze(SAMPLE,{budget:10000})});
  if(p==='/api/analyze'&&req.method==='POST')return readBody(req,d=>{if(!d)return json(res,400,{error:'Invalid JSON payload'});try{const resources=d.csv?parseCSV(d.csv):(d.resources||[]);const out=analyze(resources,{budget:d.budget,growthPct:d.growthPct});out.budget=budgetStatus(out.summary.totalMonthly,d.budget);json(res,200,out)}catch{json(res,400,{error:'Invalid CSV payload'})}});
  if(p==='/api/forecast'&&req.method==='POST')return readBody(req,d=>{if(!d)return json(res,400,{error:'Invalid JSON payload'});const total=Number(d.totalMonthly)||0;const waste=Number(d.wasteMonthly)||0;json(res,200,{forecast:forecast(total,d.budget,Number(d.months)||3,Number(d.growthPct)||5,waste),budget:budgetStatus(total,d.budget)})});

  // --- auth: real accounts, server-side (scrypt + HttpOnly session cookie)
  if(p==='/api/auth/signup'&&req.method==='POST')return readBody(req,d=>done(async()=>{
    if(!d)return json(res,400,{error:'Invalid JSON payload'});
    const r=await signup(store(),d);
    if(!r.ok)return json(res,400,{error:r.error});
    const l=await login(store(),{email:d.email,password:d.password});
    json(res,201,{ok:true,user:l.user}, {'Set-Cookie':sessionCookie(l.token)});
  }));
  if(p==='/api/auth/login'&&req.method==='POST')return readBody(req,d=>done(async()=>{
    if(!d)return json(res,400,{error:'Invalid JSON payload'});
    const r=await login(store(),d);
    if(!r.ok)return json(res,401,{error:r.error});
    json(res,200,{ok:true,user:r.user},{'Set-Cookie':sessionCookie(r.token)});
  }));
  if(p==='/api/auth/logout'&&req.method==='POST')return done(async()=>{
    await logout(store(),parseSessionCookie(req));
    json(res,200,{ok:true},{'Set-Cookie':clearSessionCookie()});
  });
  if(p==='/api/auth/me'&&req.method==='GET')return done(async()=>{
    const u=await currentUser(req);
    json(res,200,{user:publicUser(u)});
  });

  // --- workspace: the logged-in user's server-side data (resources/budget/done)
  if(p==='/api/workspace'&&req.method==='GET')return done(async()=>{
    const w=await needAuth(req,res);if(!w)return;
    json(res,200,{user:publicUser(w.user),workspace:w.ws});
  });
  if(p==='/api/workspace'&&req.method==='PUT')return readBody(req,d=>done(async()=>{
    if(!d)return json(res,400,{error:'Invalid JSON payload'});
    const w=await needAuth(req,res);if(!w)return;
    const ws=w.ws;
    if(Array.isArray(d.resources))ws.resources=d.resources;
    if(typeof d.budget==='number')ws.budget=d.budget;
    if(d.done&&typeof d.done==='object')ws.done=d.done;
    if(d.profile&&typeof d.profile==='object')ws.profile={...ws.profile,...d.profile};
    await store().saveWorkspace(w.user.id,ws);
    json(res,200,{ok:true,workspace:ws});
  }));

  // --- scans: server-side snapshots of each analysis (CSV import or live sync)
  if(p==='/api/scans'&&req.method==='GET')return done(async()=>{
    const w=await needAuth(req,res);if(!w)return;
    json(res,200,{scans:(w.ws.scans||[]).map(s=>({id:s.id,at:s.at,provider:s.provider,source:s.source,resourceCount:s.resourceCount,totalMonthly:s.totalMonthly,wasteMonthly:s.wasteMonthly,wastePct:s.wastePct,score:s.score}))});
  });
  if(p==='/api/scans'&&req.method==='POST')return readBody(req,d=>done(async()=>{
    if(!d)return json(res,400,{error:'Invalid JSON payload'});
    const w=await needAuth(req,res);if(!w)return;
    let resources,provider='Unknown',source='manual';
    try{resources=d.csv?(parseCSVReport(d.csv).rows):(d.resources||[]);if(d.csv){const rep=parseCSVReport(d.csv);provider=rep.provider!=='Unknown'?rep.provider:(rep.rows[0]?.provider||'Unknown');source='CSV import ('+provider+')'}}catch{return json(res,400,{error:'Invalid CSV payload'})}
    const out=analyze(resources,{budget:d.budget??w.ws.budget,growthPct:d.growthPct});
    out.budget=budgetStatus(out.summary.totalMonthly,d.budget??w.ws.budget);
    const scan={id:'scan_'+Date.now().toString(36),at:new Date().toISOString(),provider,source,resourceCount:out.summary.resourceCount,totalMonthly:out.summary.totalMonthly,wasteMonthly:out.summary.wasteMonthly,wastePct:out.summary.wastePct,score:out.summary.score,resources:out.resources,findings:out.findings};
    w.ws.scans=[scan,...(w.ws.scans||[])].slice(0,20);
    w.ws.resources=out.resources;
    if(typeof d.budget==='number')w.ws.budget=d.budget;
    await store().saveWorkspace(w.user.id,w.ws);
    json(res,201,{scan:{id:scan.id,at:scan.at,provider,source},...out});
  }));

  // --- integrations: real statuses, real connect verification, real sync
  if(p==='/api/integrations'&&req.method==='GET')return done(async()=>{
    const w=await workspaceFor(req);
    json(res,200,{integrations:listIntegrations(w?w.ws:null),demo:false,
      note:'Cloud adapters are real and read-only; credentials come only from server env vars. Without credentials the status is needs-credentials — never a fake live connection.'});
  });
  const integMatch=p.match(/^\/api\/integrations\/([a-z]+)\/(connect|disconnect|test-alert|sync)$/);
  if(integMatch&&req.method==='POST'){const [,id,action]=integMatch;const a=getAdapter(id);if(!a)return json(res,404,{error:'Unknown integration: '+id});
    return readBody(req,d=>done(async()=>{
      const w=await workspaceFor(req);
      if(action==='connect'){
        if(id==='slack'){
          if(!w)return json(res,401,{error:'Login required to save a Slack webhook.'});
          const r=await saveSlackWebhook(w.ws,d&&d.webhookUrl);
          if(!r.ok)return json(res,400,{error:r.error});
          await store().saveWorkspace(w.user.id,w.ws);
          return json(res,200,{ok:true,detail:r.detail,status:'live'});
        }
        const r=await a.connect(d||{});
        if(r.ok&&w){w.ws.connections=w.ws.connections||{};w.ws.connections[id]={connected:true,lastSyncAt:w.ws.connections[id]?.lastSyncAt||null,lastSyncRows:w.ws.connections[id]?.lastSyncRows??null};await store().saveWorkspace(w.user.id,w.ws)}
        return json(res,r.ok?200:400,r);
      }
      if(action==='disconnect'){
        if(w){w.ws.connections=w.ws.connections||{};delete w.ws.connections[id];await store().saveWorkspace(w.user.id,w.ws)}
        return json(res,200,a.disconnect());
      }
      if(action==='sync'){
        if(!w)return json(res,401,{error:'Login required — synced billing data is saved to your account workspace.'});
        const result=await a.sync();
        if(!result.ok)return json(res,400,result);
        const prefix=id==='aws'?'aws-ce-':id==='azure'?'az-cm-':'gcp-bq-';
        const kept=(w.ws.resources||[]).filter(r=>!String(r.id||'').startsWith(prefix));
        w.ws.resources=[...kept,...result.rows];
        const out=analyze(w.ws.resources,{budget:w.ws.budget});
        w.ws.connections=w.ws.connections||{};
        w.ws.connections[id]={connected:true,lastSyncAt:result.fetchedAt,lastSyncRows:result.rows.length};
        const scan={id:'scan_'+Date.now().toString(36),at:result.fetchedAt,provider:result.provider,source:result.source,resourceCount:out.summary.resourceCount,totalMonthly:out.summary.totalMonthly,wasteMonthly:out.summary.wasteMonthly,wastePct:out.summary.wastePct,score:out.summary.score,resources:out.resources,findings:out.findings};
        w.ws.scans=[scan,...(w.ws.scans||[])].slice(0,20);
        await store().saveWorkspace(w.user.id,w.ws);
        return json(res,200,{ok:true,status:'live',provider:result.provider,source:result.source,rows:result.rows.length,fetchedAt:result.fetchedAt,...out});
      }
      const analysis=analyze((d&&d.resources)||SAMPLE,{budget:d&&d.budget});
      return json(res,200,await testAlert(id,analysis,d&&d.budget,w?w.ws:null));
    }))}

  // --- remediation: gated, dry-run by default, AWS only, never deletes
  if(p==='/api/remediate'&&req.method==='POST')return readBody(req,d=>done(async()=>{
    if(!d)return json(res,400,{error:'Invalid JSON payload'});
    const w=await needAuth(req,res);if(!w)return;
    const r=await remediate({provider:d.provider||'aws',action:d.action,resourceId:d.resourceId,tag:d.tag,dryRun:d.dryRun!==false,confirm:d.confirm===true});
    json(res,r.ok?200:400,r);
  }));

  if(p.startsWith('/api/'))return json(res,404,{error:'Not found'});
  const file=ROUTES[p]||p.replace(/^\//,'');
  const full=path.normalize(path.join(root,file));
  if(!full.startsWith(root)||!fs.existsSync(full)||fs.statSync(full).isDirectory()){const nf=path.join(root,'views/offline.html');return send(res,404,'text/html; charset=utf-8',fs.existsSync(nf)?fs.readFileSync(nf):'Not found')}
  const ext=path.extname(full);res.writeHead(200,{'Content-Type':MIME[ext]||'application/octet-stream','Cache-Control':ext==='.html'?'no-cache':'public, max-age=3600','X-Content-Type-Options':'nosniff'});res.end(fs.readFileSync(full));
});
export default server;
if(process.argv[1]===fileURLToPath(import.meta.url)){const port=process.env.PORT||3000;server.listen(port,()=>console.log('BillShield http://localhost:'+port))}
