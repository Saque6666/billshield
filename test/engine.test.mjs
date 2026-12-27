import test from 'node:test';import assert from 'node:assert';
import {analyze,SAMPLE,parseCSV,parseCSVReport,detectProvider,forecast,budgetStatus,slackAlertPreview,INTEGRATIONS,CSV_TEMPLATES} from '../src/engine.mjs';
import * as browserEngine from '../public/engine.mjs';
import {server} from '../src/server.mjs';
test('sample finds waste, score and grade',()=>{const r=analyze(SAMPLE);assert.ok(r.summary.wasteMonthly>3000);assert.ok(r.summary.wastePct>=20);assert.ok(r.summary.score<=80);assert.ok(r.findings.length>=8)});
test('idle GPU is critical and top-ranked by saving',()=>{const r=analyze(SAMPLE);const gpu=r.findings.find(f=>f.type==='Idle GPU');assert.equal(gpu.priority,'critical');assert.ok(gpu.monthlySaving>=3000)});
test('orphaned storage saves 100%, no double counting',()=>{const r=analyze([{name:'v',service:'Block Storage',monthlyCost:100,attached:false,tagged:false}]);assert.equal(r.findings.length,1);assert.equal(r.summary.wasteMonthly,100)});
test('healthy resource has no finding',()=>{const r=analyze([{name:'api',service:'Compute',monthlyCost:1000,cpu:65,tagged:true}]);assert.equal(r.findings.length,0);assert.equal(r.summary.score,100)});
test('dev always-on and egress detected',()=>{const r=analyze([{name:'dev',service:'VM',env:'development',monthlyCost:1000,cpu:20,tagged:true},{name:'eg',service:'Data Transfer / Egress',monthlyCost:1000,tagged:true}]);assert.deepEqual(r.findings.map(f=>f.type).sort(),['Egress / data transfer','Non-production always-on'])});
test('CSV parse',()=>{const rows=parseCSV('name,provider,service,env,monthlyCost,cpu\nsrv,AWS,EC2,production,500,3');assert.equal(rows.length,1);assert.equal(rows[0].monthlyCost,500);assert.equal(analyze(rows).findings[0].type,'Idle compute')});
test('budget guardrail states',()=>{assert.equal(budgetStatus(500,1000).state,'ok');assert.equal(budgetStatus(850,1000).state,'warning');assert.equal(budgetStatus(1200,1000).state,'over');assert.equal(budgetStatus(1,0).state,'unset')});
test('empty input safe',()=>{const r=analyze([]);assert.equal(r.summary.totalMonthly,0);assert.equal(r.summary.score,100)});
test('provider detection: AWS CUR, Azure, GCP headers',()=>{
  assert.equal(detectProvider(['lineItem/ResourceId','lineItem/ProductCode','lineItem/UnblendedCost']),'AWS');
  assert.equal(detectProvider(['ResourceName','MeterName','CostInBillingCurrency']),'Azure');
  assert.equal(detectProvider(['ResourceName','ServiceDescription','Cost','ProjectId']),'GCP');
  assert.equal(detectProvider(['name','monthlyCost']),'Unknown')});
test('CSV report: AWS CUR import, currency strings, duplicates removed, warnings',()=>{
  const rep=parseCSVReport('lineItem/ResourceId,lineItem/ProductCode,lineItem/UnblendedCost\nsrv-1,AmazonEC2,"$1,200"\nsrv-1,AmazonEC2,"$1,200"\nsrv-2,AmazonEC2,300');
  assert.equal(rep.provider,'AWS');assert.equal(rep.imported,2);assert.equal(rep.duplicates,1);
  assert.equal(rep.rows[0].monthlyCost,1200);assert.equal(rep.rows[0].service,'AmazonEC2');assert.equal(rep.warnings.length,0)});
test('CSV report: Azure + GCP templates parse',()=>{
  const az=parseCSVReport(CSV_TEMPLATES.azure);assert.equal(az.provider,'Azure');assert.equal(az.rows[0].monthlyCost,1200);
  const gc=parseCSVReport(CSV_TEMPLATES.gcp);assert.equal(gc.provider,'GCP');assert.equal(gc.rows[0].owner,'my-project')});
test('forecast: breach month and optimised line',()=>{
  const f=forecast(9500,10000,3,5,3000);assert.equal(f.months[0].projected,9500);assert.equal(f.months[0].optimized,6500);
  assert.equal(f.breachMonth,3);assert.match(f.message,/month 3/);
  const ok=forecast(5000,10000,3,5,1000);assert.equal(ok.breachMonth,null)});
test('forecast in analyze summary uses budget',()=>{const r=analyze(SAMPLE,{budget:10000});assert.equal(r.summary.forecast.breachMonth,1);assert.ok(r.summary.gpu.spend>6000);assert.equal(r.summary.byEnv.production>0,true)});
test('slack preview names top savings, no send',()=>{const r=analyze(SAMPLE);const p=slackAlertPreview(r,10000);assert.equal(p.channel,'#cloud-costs');assert.match(p.text,/BillShield alert/);assert.match(p.text,/Idle GPU/)});
test('integrations list is real (not mock): AWS, Azure, GCP, Slack',()=>{assert.deepEqual(INTEGRATIONS.map(i=>i.id),['aws','azure','gcp','slack']);assert.ok(INTEGRATIONS.every(i=>i.desc))});
test('browser engine copy stays in sync with src',()=>{assert.equal(browserEngine.SAMPLE.length,SAMPLE.length);assert.equal(browserEngine.analyze(SAMPLE).summary.wasteMonthly,analyze(SAMPLE).summary.wasteMonthly);assert.equal(typeof browserEngine.parseCSVReport,'function');assert.equal(typeof browserEngine.forecast,'function')});
test('integrations + forecast APIs',async()=>{
  await new Promise(r=>server.listen(0,r));const base='http://127.0.0.1:'+server.address().port;
  try{
    const ig=await (await fetch(base+'/api/integrations')).json();assert.equal(ig.integrations.length,4);assert.equal(ig.demo,false);
    assert.ok(ig.integrations.every(i=>i.status));assert.equal(ig.integrations.find(i=>i.id==='aws').status,'needs-credentials');
    const tc=await (await fetch(base+'/api/integrations/slack/test-alert',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({resources:SAMPLE,budget:10000})})).json();assert.ok(tc.ok);assert.match(tc.preview.text,/BillShield alert/);
    const bad=await fetch(base+'/api/integrations/nope/connect',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(bad.status,404);
    const fc=await (await fetch(base+'/api/forecast',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({totalMonthly:9500,wasteMonthly:3000,budget:10000})})).json();assert.equal(fc.forecast.breachMonth,3);assert.equal(fc.budget.state,'warning');
    const h=await (await fetch(base+'/api/health')).json();assert.equal(h.version,'1.2.0');
  }finally{server.close()}
});
test('HTTP health, pages, analyze API, SAQUE credit, no founder name',async()=>{
  await new Promise(r=>server.listen(0,r));const base='http://127.0.0.1:'+server.address().port;
  try{
    const h=await (await fetch(base+'/api/health')).json();assert.equal(h.service,'billshield');assert.equal(h.pwa,true);
    for(const p of ['/','/dashboard','/scan','/resources','/recommendations','/budgets','/ai-costs','/reports','/integrations','/settings','/profile','/notifications','/about','/privacy','/terms','/contact','/help','/install','/offline','/manifest.webmanifest','/sw.js','/icons/icon-512.png']){
      const res=await fetch(base+p);assert.equal(res.status,200,p)}
    const home=await (await fetch(base+'/')).text();assert.match(home,/SAQUE/);assert.doesNotMatch(home,/Mohammed|Founded by|Founder/);
    const out=await (await fetch(base+'/api/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({resources:SAMPLE,budget:10000})})).json();
    assert.ok(out.summary.wasteMonthly>0);assert.ok(out.budget.state);
    const sw=await (await fetch(base+'/sw.js')).text();assert.match(sw,/api/);
  }finally{server.close()}
});
