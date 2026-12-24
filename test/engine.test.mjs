import test from 'node:test';import assert from 'node:assert';
import {analyze,SAMPLE,parseCSV,budgetStatus} from '../src/engine.mjs';
import {server} from '../src/server.mjs';
test('sample finds waste, score and grade',()=>{const r=analyze(SAMPLE);assert.ok(r.summary.wasteMonthly>3000);assert.ok(r.summary.wastePct>=20);assert.ok(r.summary.score<=80);assert.ok(r.findings.length>=8)});
test('idle GPU is critical and top-ranked by saving',()=>{const r=analyze(SAMPLE);const gpu=r.findings.find(f=>f.type==='Idle GPU');assert.equal(gpu.priority,'critical');assert.ok(gpu.monthlySaving>=3000)});
test('orphaned storage saves 100%, no double counting',()=>{const r=analyze([{name:'v',service:'Block Storage',monthlyCost:100,attached:false,tagged:false}]);assert.equal(r.findings.length,1);assert.equal(r.summary.wasteMonthly,100)});
test('healthy resource has no finding',()=>{const r=analyze([{name:'api',service:'Compute',monthlyCost:1000,cpu:65,tagged:true}]);assert.equal(r.findings.length,0);assert.equal(r.summary.score,100)});
test('dev always-on and egress detected',()=>{const r=analyze([{name:'dev',service:'VM',env:'development',monthlyCost:1000,cpu:20,tagged:true},{name:'eg',service:'Data Transfer / Egress',monthlyCost:1000,tagged:true}]);assert.deepEqual(r.findings.map(f=>f.type).sort(),['Egress / data transfer','Non-production always-on'])});
test('CSV parse',()=>{const rows=parseCSV('name,provider,service,env,monthlyCost,cpu\nsrv,AWS,EC2,production,500,3');assert.equal(rows.length,1);assert.equal(rows[0].monthlyCost,500);assert.equal(analyze(rows).findings[0].type,'Idle compute')});
test('budget guardrail states',()=>{assert.equal(budgetStatus(500,1000).state,'ok');assert.equal(budgetStatus(850,1000).state,'warning');assert.equal(budgetStatus(1200,1000).state,'over');assert.equal(budgetStatus(1,0).state,'unset')});
test('empty input safe',()=>{const r=analyze([]);assert.equal(r.summary.totalMonthly,0);assert.equal(r.summary.score,100)});
test('HTTP health, pages, analyze API, SAQUE credit, no founder name',async()=>{
  await new Promise(r=>server.listen(0,r));const base='http://127.0.0.1:'+server.address().port;
  try{
    const h=await (await fetch(base+'/api/health')).json();assert.equal(h.service,'billshield');assert.equal(h.pwa,true);
    for(const p of ['/','/dashboard','/scan','/resources','/recommendations','/budgets','/ai-costs','/reports','/settings','/profile','/notifications','/about','/privacy','/terms','/contact','/help','/install','/offline','/manifest.webmanifest','/sw.js','/icons/icon-512.png']){
      const res=await fetch(base+p);assert.equal(res.status,200,p)}
    const home=await (await fetch(base+'/')).text();assert.match(home,/SAQUE/);assert.doesNotMatch(home,/Mohammed|Founded by|Founder/);
    const out=await (await fetch(base+'/api/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({resources:SAMPLE,budget:10000})})).json();
    assert.ok(out.summary.wasteMonthly>0);assert.ok(out.budget.state);
    const sw=await (await fetch(base+'/sw.js')).text();assert.match(sw,/api/);
  }finally{server.close()}
});
