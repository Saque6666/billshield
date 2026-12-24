// BillShield waste engine — shared by server, browser and tests. No dependencies.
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
const num=v=>{const n=Number(v);return Number.isFinite(n)?n:null};
export function normalize(r,i=0){return{id:String(r.id||('r'+(i+1))),name:String(r.name||r.resource||('resource-'+(i+1))),provider:String(r.provider||r.cloud||'Unknown'),service:String(r.service||r.type||'Compute'),env:String(r.env||r.environment||'production').toLowerCase(),monthlyCost:Math.max(0,num(r.monthlyCost??r.cost??r.monthly_cost)??0),cpu:num(r.cpu??r.cpuUtilization),gpu:num(r.gpu??r.gpuUtilization),idleDays:Math.max(0,num(r.idleDays??r.idle_days)??0),attached:r.attached===undefined?true:![false,'false','no',0].includes(r.attached),tagged:r.tagged===undefined?true:![false,'false','no',0].includes(r.tagged),owner:String(r.owner||'Unknown'),region:String(r.region||'global')}}
export function analyze(input){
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
    findings.push({id:r.id+'-'+top.type.toLowerCase().replace(/[^a-z]+/g,'-'),resourceId:r.id,resource:r.name,provider:r.provider,service:r.service,env:r.env,owner:r.owner,monthlyCost:r.monthlyCost,type:top.type,priority:top.priority,why:top.why,fix:top.fix,also:cands.slice(1).map(c=>c.type),monthlySaving:Math.round(r.monthlyCost*top.rate),annualSaving:Math.round(r.monthlyCost*top.rate*12),status:'open'});
  }
  findings.sort((a,b)=>b.monthlySaving-a.monthlySaving);
  const total=resources.reduce((s,r)=>s+r.monthlyCost,0);
  const waste=findings.reduce((s,f)=>s+f.monthlySaving,0);
  const wastePct=total?Math.round(waste/total*100):0;
  const byProvider={},byType={};
  for(const r of resources)byProvider[r.provider]=(byProvider[r.provider]||0)+r.monthlyCost;
  for(const f of findings)byType[f.type]=(byType[f.type]||0)+f.monthlySaving;
  return{resources,findings,summary:{resourceCount:resources.length,totalMonthly:Math.round(total),wasteMonthly:Math.round(waste),wasteAnnual:Math.round(waste*12),wastePct,score:Math.max(0,Math.min(100,100-wastePct)),grade:wastePct<10?'A':wastePct<20?'B':wastePct<30?'C':'D',critical:findings.filter(f=>f.priority==='critical').length,untagged:resources.filter(r=>!r.tagged).length,forecastMonthly:Math.round(total),optimizedMonthly:Math.round(total-waste)},byProvider,byType};
}
export function parseCSV(text){
  const lines=String(text||'').trim().split(/\r?\n/).filter(Boolean);
  if(lines.length<2)return[];
  const split=l=>{const out=[];let cur='',q=false;for(const ch of l){if(ch==='"')q=!q;else if(ch===','&&!q){out.push(cur.trim());cur=''}else cur+=ch}out.push(cur.trim());return out};
  const head=split(lines[0]).map(h=>h.toLowerCase().replace(/[^a-z]/g,''));
  const map={name:'name',resource:'name',provider:'provider',cloud:'provider',service:'service',type:'service',env:'env',environment:'env',monthlycost:'monthlyCost',cost:'monthlyCost',cpu:'cpu',cpuutilization:'cpu',gpu:'gpu',gpuutilization:'gpu',idledays:'idleDays',attached:'attached',tagged:'tagged',owner:'owner',region:'region'};
  return lines.slice(1).map((l,i)=>{const cells=split(l),o={id:'imp'+(i+1)};head.forEach((h,j)=>{if(map[h])o[map[h]]=cells[j]});return normalize(o,i)});
}
export function budgetStatus(totalMonthly,budget){
  const b=num(budget);if(!b||b<=0)return{state:'unset',pct:null,message:'Set a monthly budget to activate guardrails.'};
  const pct=Math.round(totalMonthly/b*100);
  return{state:pct>=100?'over':pct>=80?'warning':'ok',pct,message:pct>=100?`Forecast is ${pct}% of budget — bill shock risk. Act on critical findings now.`:pct>=80?`Forecast is ${pct}% of budget — approaching the guardrail.`:`Forecast is ${pct}% of budget — inside the guardrail.`};
}
export const CSV_TEMPLATE='name,provider,service,env,monthlyCost,cpu,gpu,idleDays,attached,tagged,owner,region\nmy-server,AWS,EC2 Compute,production,1200,12,,0,true,true,Platform,us-east-1';
