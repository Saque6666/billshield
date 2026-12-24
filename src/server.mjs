import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {analyze,SAMPLE,parseCSV,budgetStatus,forecast,slackAlertPreview} from './engine.mjs';
import {listIntegrations,getAdapter,testAlert} from './adapters/index.mjs';
const VERSION='1.1.0';
const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','public');
const ROUTES={'/':'index.html','/dashboard':'views/dashboard.html','/scan':'views/scan.html','/resources':'views/resources.html','/recommendations':'views/recommendations.html','/budgets':'views/budgets.html','/ai-costs':'views/ai-costs.html','/reports':'views/reports.html','/integrations':'views/integrations.html','/settings':'views/settings.html','/profile':'views/profile.html','/notifications':'views/notifications.html','/about':'views/about.html','/privacy':'views/privacy.html','/terms':'views/terms.html','/contact':'views/contact.html','/help':'views/help.html','/install':'views/install.html','/offline':'views/offline.html'};
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon'};
const send=(res,code,type,body)=>{res.writeHead(code,{'Content-Type':type,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(body)};
const json=(res,code,obj)=>send(res,code,'application/json',JSON.stringify(obj));
const readBody=(req,cb)=>{let b='';req.on('data',c=>{b+=c;if(b.length>2e6)req.destroy()});req.on('end',()=>{try{cb(JSON.parse(b||'{}'))}catch{cb(null)}})};
export const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://x');const p=url.pathname;
  if(p==='/api/health')return json(res,200,{ok:true,service:'billshield',version:VERSION,pwa:true});
  if(p==='/api/sample')return json(res,200,{resources:SAMPLE,...analyze(SAMPLE,{budget:10000})});
  if(p==='/api/analyze'&&req.method==='POST')return readBody(req,d=>{if(!d)return json(res,400,{error:'Invalid JSON payload'});try{const resources=d.csv?parseCSV(d.csv):(d.resources||[]);const out=analyze(resources,{budget:d.budget,growthPct:d.growthPct});out.budget=budgetStatus(out.summary.totalMonthly,d.budget);json(res,200,out)}catch{json(res,400,{error:'Invalid CSV payload'})}});
  if(p==='/api/forecast'&&req.method==='POST')return readBody(req,d=>{if(!d)return json(res,400,{error:'Invalid JSON payload'});const total=Number(d.totalMonthly)||0;const waste=Number(d.wasteMonthly)||0;json(res,200,{forecast:forecast(total,d.budget,Number(d.months)||3,Number(d.growthPct)||5,waste),budget:budgetStatus(total,d.budget)})});
  if(p==='/api/integrations'&&req.method==='GET')return json(res,200,{integrations:listIntegrations(),demo:true,note:'Mock integrations — no real credentials, no live calls.'});
  const integMatch=p.match(/^\/api\/integrations\/([a-z]+)\/(connect|disconnect|test-alert)$/);
  if(integMatch&&req.method==='POST'){const [,id,action]=integMatch;const a=getAdapter(id);if(!a)return json(res,404,{error:'Unknown integration: '+id});
    return readBody(req,d=>{if(action==='connect')return json(res,200,a.connect(d||{}));
      if(action==='disconnect')return json(res,200,a.disconnect());
      const analysis=analyze((d&&d.resources)||SAMPLE,{budget:d&&d.budget});return json(res,200,testAlert(id,analysis,d&&d.budget))})}
  if(p.startsWith('/api/'))return json(res,404,{error:'Not found'});
  const file=ROUTES[p]||p.replace(/^\//,'');
  const full=path.normalize(path.join(root,file));
  if(!full.startsWith(root)||!fs.existsSync(full)||fs.statSync(full).isDirectory()){const nf=path.join(root,'views/offline.html');return send(res,404,'text/html; charset=utf-8',fs.existsSync(nf)?fs.readFileSync(nf):'Not found')}
  const ext=path.extname(full);res.writeHead(200,{'Content-Type':MIME[ext]||'application/octet-stream','Cache-Control':ext==='.html'?'no-cache':'public, max-age=3600','X-Content-Type-Options':'nosniff'});res.end(fs.readFileSync(full));
});
export default server;
if(process.argv[1]===fileURLToPath(import.meta.url)){const port=process.env.PORT||3000;server.listen(port,()=>console.log('BillShield http://localhost:'+port))}
