// BillShield waste engine v1.2.0 — shared by server, browser and tests. No dependencies.
// International framing only. Credit: SAQUE.
export const SAMPLE = [
  {id:'r1',name:'api-prod-1',provider:'AWS',service:'EC2 Compute',env:'production',monthlyCost:1240,cpu:62,gpu:null,idleDays:0,attached:true,tagged:true,owner:'Platform',region:'us-east-1'},
  {id:'r2',name:'api-prod-2-oversized',provider:'AWS',service:'EC2 Compute',env:'production',monthlyCost:2480,cpu:11,gpu:null,idleDays:0,attached:true,tagged:true,owner:'Platform',region:'us-east-1'},
  {id:'r3',name:'forgotten-staging',provider:'AWS',service:'EC2 Compute',env:'staging',monthlyCost:890,cpu:2,gpu:null,idleDays:47,attached:true,tagged:false,owner:'Unknown',region:'eu-west-1'},
  {id:'r4',name:'gpu-training-01',provider:'GCP',service:'GPU Compute',env:'production',monthlyCost:4200,cpu:18,gpu:4,idleDays:12,attached:true,tagged:true,owner:'AI Team',region:'us-central1'},
  {id:'r5',name:'orphan-volume-500gb',provider:'AWS',service:'Block Storage',env:'production',monthlyCost:210,cpu:null,gpu:null,idleDays:90,attached:false,tagged:false,owner:'Unknown',region:'us-east-1'},
  {id:'r6',name:'dev-box-always-on',provider:'Azure',service:'Virtual Machine',env:'development',monthlyCost:640,cpu:14,gpu:null,idleDays:0,attached:true,tagged:true,owner:'Engineering',region:'westeurope'},
  {id:'r7',name:'cross-region-egress',provider:'AWS',service:'Data Transfer / Egress',env:'production',monthlyCost:1730,cpu:null,gpu:null,idleDays:0,attached:true,tagged:true,owner:'Platform',region:'global'},
  {id:'r8',name:'old-snapshots-2024',provider:'Azure',service:'Snapshot Backup',env:'production',monthlyCost:340,cpu:null,gpu:null,idleDays:210,attached:false,tagged:false,owner:'Unknown',region:'eastus'},
  {id:'r9',name:'db-main',provider:'GCP',service:'Cloud SQL Database',env:'production',monthlyCost:1980,cpu:58,gpu:null,idleDays:0,attached:true,tagged:true,owner:'Data',region:'asia-south1'},
  {id:'r10',name:'test-cluster-weekend',provider:'GCP',service:'Kubernetes',env:'test',monthlyCost:1120,cpu:8,gpu:null,idleDays:5,attached:true,tagged:true,owner:'QA',region:'europe-west2'},
  {id:'r11',name:'idle-load-balancer',provider:'AWS',service:'Load Balancer',env:'production',monthlyCost:180,cpu:1,gpu:null,idleDays:63,attached:true,tagged:false,owner:'Unknown',region:'us-west-2'},
  {id:'r12',name:'inference-endpoint-v1',provider:'AWS',service:'GPU Inference',env:'production',monthlyCost:2650,cpu:22,gpu:7,idleDays:21,attached:true,tagged:true,owner:'AI Team',region:'us-east-1'},
];
// Strip currency symbols, thousands separators and trailing % before parsing.
const num=v=>{if(v===null||v===undefined||v==='')return null;const n=Number(String(v).replace(/[$€£,\s%]/g,''));return Number.isFinite(n)?n:null};
export function normalize(r,i=0){return{id:String(r.id||('r'+(i+1))),name:String(r.name||r.resource||('resource-'+(i+1))),provider:String(r.provider||r.cloud||'Unknown'),service:String(r.service||r.type||'Compute'),env:String(r.env||r.environment||'production').toLowerCase(),monthlyCost:Math.max(0,num(r.monthlyCost??r.cost??r.monthly_cost)??0),cpu:num(r.cpu??r.cpuUtilization),gpu:num(r.gpu??r.gpuUtilization),idleDays:Math.max(0,num(r.idleDays??r.idle_days)??0),attached:r.attached===undefined?true:![false,'false','no',0].includes(r.attached),tagged:r.tagged===undefined?true:![false,'false','no',0].includes(r.tagged),owner:String(r.owner||'Unknown'),region:String(r.region||'global')}}
export function analyze(input,opts={}){
  const resources=(input||[]).map(normalize);
  const findings=[];
  for(const r of resources){
    const cands=[];
    const svc=r.service.toLowerCase();
    if(!r.attached&&(svc.includes('storage')||svc.includes('snapshot')||svc.includes('volume')||svc.includes('backup')))cands.push({type:'Orphaned storage',rate:1,priority:'high',fix:'Snapshot if legally required, then delete the unattached resource and set a lifecycle policy.',why:'Unattached storage/snapshots keep billing with zero users.'});
    if(r.gpu!==null&&r.gpu<10)cands.push({type:'Idle GPU',rate:.85,priority:'critical',fix:'Stop or scale to zero between jobs; use spot/preemptible or scheduled GPU pools.',why:`GPU utilisation is only ${r.gpu}% — the most expensive idle resource in cloud.`});
    if(r.cpu!==null&&r.cpu<5)cands.push({type:'Idle compute',rate:.9,priority:'critical',fix:'Stop, snapshot, or delete after owner confirmation; add auto-stop after 7 idle days.',why:`CPU utilisation is ${r.cpu}%${r.idleDays?` and it has been idle ${r.idleDays} days`:''}.`});
    else if(r.cpu!==null&&r.cpu<20&&!svc.includes('gpu'))cands.push({type:'Oversized instance',rate:.4,priority:'high',fix:'Rightsize one or two sizes down and re-check p95 CPU/memory for 14 days.',why:`CPU utilisation is only ${r.cpu}% — you are paying for capacity you do not use.`});
    if(['development','dev','test','staging'].includes(r.env)&&(r.cpu===null||r.cpu<30))cands.push({type:'Non-production always-on',rate:.65,priority:'high',fix:'Schedule nights/weekends off (about 65% of hours) or use ephemeral environments.',why:`${r.env} environments rarely need 24×7 uptime.`});
    if(svc.includes('egress')||svc.includes('data transfer'))cands.push({type:'Egress / data transfer',rate:.3,priority:'medium',fix:'Keep traffic in-region, add CDN/cache, compress payloads, review cross-cloud replication.',why:'Egress is the silent bill-shock line item with no owner.'});
    if(!r.tagged)cands.push({type:'Untagged / no owner',rate:.05,priority:'medium',fix:'Tag owner, team, environment and cost centre; block untagged creation by policy.',why:'No owner means nobody feels the bill — waste hides here.'});
    if(!cands.length)continue;
    cands.sort((a,b)=>b.rate-a.rate);
    const top=cands[0];
    // No double-counting: exactly ONE finding per resource — the highest-rate
    // candidate. Lesser candidates are listed as context only, never summed.
    findings.push({id:r.id+'-'+top.type.toLowerCase().replace(/[^a-z]+/g,'-'),resourceId:r.id,resource:r.name,provider:r.provider,service:r.service,env:r.env,owner:r.owner,monthlyCost:r.monthlyCost,type:top.type,priority:top.priority,why:top.why,fix:top.fix,also:cands.slice(1).map(c=>c.type),monthlySaving:Math.round(r.monthlyCost*top.rate),annualSaving:Math.round(r.monthlyCost*top.rate*12),savingKind:'estimate',status:'open'});
  }
  findings.sort((a,b)=>b.monthlySaving-a.monthlySaving);
  const total=resources.reduce((s,r)=>s+r.monthlyCost,0);
  const waste=findings.reduce((s,f)=>s+f.monthlySaving,0);
  const wastePct=total?Math.round(waste/total*100):0;
  const byProvider={},byType={},byEnv={};
  for(const r of resources){byProvider[r.provider]=(byProvider[r.provider]||0)+r.monthlyCost;byEnv[r.env]=(byEnv[r.env]||0)+r.monthlyCost}
  for(const f of findings)byType[f.type]=(byType[f.type]||0)+f.monthlySaving;
  const gpuResources=resources.filter(r=>r.gpu!==null||/gpu|inference/i.test(r.service));
  const gpuWaste=findings.filter(f=>/gpu/i.test(f.type)).reduce((s,f)=>s+f.monthlySaving,0);
  return{resources,findings,summary:{resourceCount:resources.length,totalMonthly:Math.round(total),wasteMonthly:Math.round(waste),wasteAnnual:Math.round(waste*12),wastePct,score:Math.max(0,Math.min(100,100-wastePct)),grade:wastePct<10?'A':wastePct<20?'B':wastePct<30?'C':'D',critical:findings.filter(f=>f.priority==='critical').length,untagged:resources.filter(r=>!r.tagged).length,forecastMonthly:Math.round(total),optimizedMonthly:Math.round(total-waste),savingsKind:'estimate',savingsNote:'All savings are utilisation-rule estimates, not measured bills — confirm with the resource owner before acting.',gpu:{count:gpuResources.length,spend:Math.round(gpuResources.reduce((s,r)=>s+r.monthlyCost,0)),wasteMonthly:Math.round(gpuWaste)},forecast:forecast(total,opts.budget,3,opts.growthPct??5,waste),byEnv,byProvider},byProvider,byType,byEnv};
}
// --- Forecast: month-by-month projection with a growth assumption, plus the
// optimised (all waste fixed) line, and the first month the budget is breached.
export function forecast(totalMonthly,budget,months=3,growthPct=5,wasteMonthly=0){
  const b=num(budget);const g=1+(num(growthPct)??5)/100;const out=[];
  const optimized=Math.max(0,Math.round(totalMonthly-wasteMonthly));
  for(let m=1;m<=months;m++){const projected=Math.round(totalMonthly*Math.pow(g,m-1));
    out.push({month:m,projected,optimized,pctOfBudget:b?Math.round(projected/b*100):null,breach:!!b&&projected>=b})}
  // Optimised line: spend with all detected waste fixed, held flat.
  const breachMonth=out.find(m=>m.breach)?.month??null;
  return{months:out,breachMonth,message:!b?'Set a monthly budget to activate forecast alerts.':breachMonth?`Budget breached in month ${breachMonth} at current growth — fix critical findings now.`:`No budget breach forecast in the next ${months} months at ${growthPct}% monthly growth.`};
}
// --- CSV import: provider-aware, tolerant of real billing exports. -----------
const ALIASES={
  name:'name',resource:'name',resourcename:'name',lineitemresourceid:'name',
  provider:'provider',cloud:'provider',
  service:'service',type:'service',lineitemproductcode:'service',productcode:'service',metername:'service',servicedescription:'service',skudescription:'service',
  env:'env',environment:'env',
  monthlycost:'monthlyCost',cost:'monthlyCost',unblendedcost:'monthlyCost',lineitemunblendedcost:'monthlyCost',blendedcost:'monthlyCost',lineitemblendedcost:'monthlyCost',costinbillingcurrency:'monthlyCost',costinusd:'monthlyCost',amount:'monthlyCost',
  cpu:'cpu',cpuutilization:'cpu',cpuutilisation:'cpu',averagecpuutilization:'cpu',
  gpu:'gpu',gpuutilization:'gpu',gpuutilisation:'gpu',
  idledays:'idleDays',idle:'idleDays',
  attached:'attached',isattached:'attached',
  tagged:'tagged',hastags:'tagged',
  owner:'owner',projectid:'owner',projectname:'owner',resourcegroup:'owner',account:'owner',
  region:'region',availabilityzone:'region',location:'region',
};
export function detectProvider(headers){
  const h=new Set(headers.map(x=>String(x).toLowerCase().replace(/[^a-z]/g,'')));
  let aws=0,azure=0,gcp=0;
  if(h.has('lineitemproductcode')||h.has('unblendedcost')||h.has('lineitemusagetype'))aws+=3;
  if(h.has('lineitemoperation'))aws+=1;
  if(h.has('costinbillingcurrency')||h.has('metername')||h.has('resourcegroup'))azure+=3;
  if(h.has('billingcurrency'))azure+=1;
  if(h.has('servicedescription')||h.has('skudescription')||h.has('projectid'))gcp+=3;
  if(h.has('usagestarttime')||h.has('invoiceid'))gcp+=1;
  if(aws>=azure&&aws>=gcp&&aws>0)return'AWS';
  if(azure>=gcp&&azure>0)return'Azure';
  if(gcp>0)return'GCP';
  return'Unknown';
}
const splitRow=l=>{const out=[];let cur='',q=false;for(const ch of l){if(ch==='"')q=!q;else if(ch===','&&!q){out.push(cur.trim());cur=''}else cur+=ch}out.push(cur.trim());return out};
export function parseCSVReport(text){
  const lines=String(text||'').trim().split(/\r?\n/).filter(Boolean);
  if(lines.length<2)return{rows:[],provider:'Unknown',warnings:['CSV needs a header row plus at least one data row.'],imported:0,skipped:0,duplicates:0};
  const headRaw=splitRow(lines[0]);
  const head=headRaw.map(h=>h.toLowerCase().replace(/[^a-z]/g,''));
  const provider=detectProvider(headRaw);
  const warnings=[];const unmapped=headRaw.filter((h,i)=>!ALIASES[head[i]]);
  if(unmapped.length)warnings.push('Ignored unrecognised columns: '+unmapped.join(', ')+'.');
  if(provider==='Unknown')warnings.push('Provider not detected from headers — costs still imported; set the provider column if you have one.');
  const seen=new Set();const rows=[];let skipped=0,duplicates=0,zeroCost=0;
  lines.slice(1).forEach((l,i)=>{
    const cells=splitRow(l);const o={id:'imp'+(i+1)};
    head.forEach((h,j)=>{if(ALIASES[h])o[ALIASES[h]]=cells[j]});
    const r=normalize(o,i);
    if(r.provider==='Unknown'&&provider!=='Unknown')r.provider=provider; // CUR/Azure/GCP exports name no provider column — stamp the detected one
    if(!r.name||r.name.startsWith('resource-')){skipped++;return}
    const key=(r.name+'|'+r.provider+'|'+r.service).toLowerCase();
    if(seen.has(key)){duplicates++;return}
    seen.add(key);
    if(r.monthlyCost===0)zeroCost++;
    rows.push(r);
  });
  if(skipped)warnings.push(skipped+' row(s) skipped (no resource name).');
  if(zeroCost)warnings.push(zeroCost+' row(s) with $0 cost imported — check the cost column mapping.');
  return{rows,provider,warnings,imported:rows.length,skipped,duplicates};
}
// Backwards-compatible: returns the rows array, with .provider and .warnings attached.
export function parseCSV(text){const rep=parseCSVReport(text);const rows=rep.rows;rows.provider=rep.provider;rows.warnings=rep.warnings;return rows}
export function budgetStatus(totalMonthly,budget){
  const b=num(budget);if(!b||b<=0)return{state:'unset',pct:null,message:'Set a monthly budget to activate guardrails.'};
  const pct=Math.round(totalMonthly/b*100);
  return{state:pct>=100?'over':pct>=80?'warning':'ok',pct,message:pct>=100?`Forecast is ${pct}% of budget — bill shock risk. Act on critical findings now.`:pct>=80?`Forecast is ${pct}% of budget — approaching the guardrail.`:`Forecast is ${pct}% of budget — inside the guardrail.`};
}
// --- Real integrations (v1.2.0): read-only cloud adapters + real Slack send.
// Cloud credentials are NEVER collected in the browser and NEVER stored in the
// database. They live only as server environment variables (see docs/BACKEND.md).
// Each adapter reports its real status: 'live' (credentials present and the last
// live call succeeded), 'needs-credentials' (env vars missing), or 'error'.
// Slack is the exception: its webhook URL is stored server-side in the workspace
// (it is a send-only URL, revocable in Slack) and a test alert really POSTs to it.
export const INTEGRATIONS=[
  {id:'aws',name:'AWS',kind:'cloud',icon:'☁️',desc:'Read-only Cost Explorer (GetCostAndUsage) + CUR / Cost Explorer CSV import.',setup:'Set AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY (read-only billing policy, e.g. AWSBillingReadOnlyAccess) as server env vars, then Sync. Or import a CUR CSV on the Scan page — no credentials needed.'},
  {id:'azure',name:'Azure',kind:'cloud',icon:'🔷',desc:'Read-only Cost Management query API + Cost Management CSV export import.',setup:'Set AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET and AZURE_SUBSCRIPTION_ID (Cost Management Reader) as server env vars, then Sync. Or import a Cost Management CSV on the Scan page.'},
  {id:'gcp',name:'GCP',kind:'cloud',icon:'🌐',desc:'Read-only billing export via BigQuery + billing CSV import.',setup:'Set GCP_SERVICE_ACCOUNT_JSON (billing viewer service account) and GCP_BILLING_TABLE (project.dataset.gcp_billing_export_v1_XXXX) as server env vars, then Sync. Or import a billing CSV on the Scan page.'},
  {id:'slack',name:'Slack alerts',kind:'alert',icon:'💬',desc:'Post budget warnings and critical waste findings to a channel.',setup:'Save a Slack incoming-webhook URL below. A test alert really sends to that channel; without a webhook it is a preview only.'},
];
export function slackAlertPreview(analysis,budget){
  const s=analysis.summary;const b=budgetStatus(s.totalMonthly,budget);
  const top=analysis.findings.slice(0,3);
  const lines=[`:shield: *BillShield alert* — waste ${'$'+s.wasteMonthly.toLocaleString('en-US')}/mo (${s.wastePct}% of spend) · score ${s.score}/100 (${s.grade})`,`:moneybag: Forecast ${'$'+s.totalMonthly.toLocaleString('en-US')}/mo vs budget ${budget?'$'+Number(budget).toLocaleString('en-US'):''} — ${b.message}`];
  for(const f of top)lines.push(`:warning: *${f.type}* — ${f.resource}: save ${'$'+f.monthlySaving.toLocaleString('en-US')}/mo. Fix: ${f.fix}`);
  if(!top.length)lines.push(':tada: No waste found in the latest scan.');
  return{text:lines.join('\n'),channel:'#cloud-costs',username:'BillShield'};
}
export const CSV_TEMPLATE='name,provider,service,env,monthlyCost,cpu,gpu,idleDays,attached,tagged,owner,region\nmy-server,AWS,EC2 Compute,production,1200,12,,0,true,true,Platform,us-east-1';
export const CSV_TEMPLATES={
  billshield:CSV_TEMPLATE,
  aws:'lineItem/ResourceId,lineItem/ProductCode,lineItem/UsageType,lineItem/UnblendedCost,lineItem/AvailabilityZone\nmy-server,AmazonEC2,BoxUsage,1200,us-east-1a',
  azure:'ResourceName,MeterName,CostInBillingCurrency,ResourceGroup,Location\nmy-server,Standard_D2s_v3,1200,prod-rg,westeurope',
  gcp:'ResourceName,ServiceDescription,Cost,ProjectId,Location\nmy-server,Compute Engine,1200,my-project,us-central1',
};
