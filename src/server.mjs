import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {analyze,SAMPLE,parseCSV,budgetStatus} from './engine.mjs';
const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','public');
const ROUTES={'/':'index.html','/dashboard':'views/dashboard.html','/scan':'views/scan.html','/resources':'views/resources.html','/recommendations':'views/recommendations.html','/budgets':'views/budgets.html','/ai-costs':'views/ai-costs.html','/reports':'views/reports.html','/settings':'views/settings.html','/profile':'views/profile.html','/notifications':'views/notifications.html','/about':'views/about.html','/privacy':'views/privacy.html','/terms':'views/terms.html','/contact':'views/contact.html','/help':'views/help.html','/install':'views/install.html','/offline':'views/offline.html'};
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon'};
const send=(res,code,type,body)=>{res.writeHead(code,{'Content-Type':type,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(body)};
const json=(res,code,obj)=>send(res,code,'application/json',JSON.stringify(obj));
export const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://x');const p=url.pathname;
  if(p==='/api/health')return json(res,200,{ok:true,service:'billshield',version:'1.0.0',pwa:true});
  if(p==='/api/sample')return json(res,200,{resources:SAMPLE,...analyze(SAMPLE)});
  if(p==='/api/analyze'&&req.method==='POST'){let b='';req.on('data',c=>{b+=c;if(b.length>2e6)req.destroy()});req.on('end',()=>{try{const d=JSON.parse(b||'{}');const resources=d.csv?parseCSV(d.csv):(d.resources||[]);const out=analyze(resources);out.budget=budgetStatus(out.summary.totalMonthly,d.budget);json(res,200,out)}catch(e){json(res,400,{error:'Invalid JSON or CSV payload'})}});return}
  if(p.startsWith('/api/'))return json(res,404,{error:'Not found'});
  const file=ROUTES[p]||p.replace(/^\//,'');
  const full=path.normalize(path.join(root,file));
  if(!full.startsWith(root)||!fs.existsSync(full)||fs.statSync(full).isDirectory()){const nf=path.join(root,'views/offline.html');return send(res,404,'text/html; charset=utf-8',fs.existsSync(nf)?fs.readFileSync(nf):'Not found')}
  const ext=path.extname(full);res.writeHead(200,{'Content-Type':MIME[ext]||'application/octet-stream','Cache-Control':ext==='.html'?'no-cache':'public, max-age=3600','X-Content-Type-Options':'nosniff'});res.end(fs.readFileSync(full));
});
export default server;
if(process.argv[1]===fileURLToPath(import.meta.url)){const port=process.env.PORT||3000;server.listen(port,()=>console.log('BillShield http://localhost:'+port))}
