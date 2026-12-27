// BillShield v1.2.0 — tests for the REAL paths: auth, server-side store,
// live-cloud status (needs-credentials, never faked), SigV4, remediation gate.
import test from 'node:test';import assert from 'node:assert';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
process.env.BILLSHIELD_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'billshield-test-'));
delete process.env.DATABASE_URL;delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.AWS_ACCESS_KEY_ID;delete process.env.AWS_SECRET_ACCESS_KEY;
delete process.env.AZURE_TENANT_ID;delete process.env.AZURE_CLIENT_ID;
delete process.env.AZURE_CLIENT_SECRET;delete process.env.AZURE_SUBSCRIPTION_ID;
delete process.env.GCP_SERVICE_ACCOUNT_JSON;delete process.env.GCP_BILLING_TABLE;
import {server} from '../src/server.mjs';
import {analyze,SAMPLE} from '../src/engine.mjs';
import {signAws,cloudStatus,awsSync,azureSync,gcpSync,remediate} from '../src/cloud.mjs';
import {FileStore,Store} from '../src/store.mjs';
import {signup,login,hashPassword,verifyPassword} from '../src/auth.mjs';

const withServer=async(fn)=>{await new Promise(r=>server.listen(0,r));const base='http://127.0.0.1:'+server.address().port;try{await fn(base)}finally{server.close()}};
const post=async(base,p,body,cookie,method='POST')=>{const h={'Content-Type':'application/json'};if(cookie)h.Cookie=cookie;const r=await fetch(base+p,{method,headers:h,body:JSON.stringify(body)});return{r,j:await r.json()}};
const cookieOf=r=>{const c=r.headers.get('set-cookie')||'';return c.split(';')[0]};

test('savings are labelled estimates, never presented as measured bills',()=>{
  const r=analyze(SAMPLE);
  assert.equal(r.summary.savingsKind,'estimate');
  assert.match(r.summary.savingsNote,/estimates/);
  assert.ok(r.findings.every(f=>f.savingKind==='estimate'));
});

test('auth: scrypt hashing verifies, wrong password fails',()=>{
  const salt='00'.repeat(16);
  const u={passwordHash:hashPassword('correct horse',salt),salt};
  assert.equal(verifyPassword('correct horse',u),true);
  assert.equal(verifyPassword('wrong',u),false);
});

test('auth: signup validation + duplicate rejection (server store)',async()=>{
  const store=new Store(new FileStore(process.env.BILLSHIELD_DATA_DIR));
  await store.init();
  const bad=await signup(store,{email:'not-an-email',password:'longenough'});
  assert.equal(bad.ok,false);
  const short=await signup(store,{email:'a@b.co',password:'short'});
  assert.equal(short.ok,false);
  const ok=await signup(store,{email:'ace@example.com',password:'supersecret1',name:'Ace'});
  assert.equal(ok.ok,true);assert.equal(ok.user.email,'ace@example.com');assert.equal(ok.user.passwordHash,undefined);
  const dup=await signup(store,{email:'ace@example.com',password:'supersecret1'});
  assert.equal(dup.ok,false);assert.match(dup.error,/already exists/);
  const l=await login(store,{email:'ace@example.com',password:'supersecret1'});
  assert.equal(l.ok,true);assert.ok(l.token.length>=64);
  const badLogin=await login(store,{email:'ace@example.com',password:'nope-nope-nope'});
  assert.equal(badLogin.ok,false);
});

test('store: file backend round-trips users + workspace',async()=>{
  const store=new Store(new FileStore(process.env.BILLSHIELD_DATA_DIR));
  await store.init();
  const u={id:'u_test1',email:'ws@example.com',name:'W',passwordHash:'x',salt:'y',createdAt:new Date().toISOString()};
  await store.createUser(u);
  const ws=await store.getWorkspace('u_test1');
  assert.deepEqual(ws.resources,[]);
  ws.resources=[{id:'r1',name:'srv',monthlyCost:100}];ws.budget=500;
  await store.saveWorkspace('u_test1',ws);
  const back=await store.getWorkspace('u_test1');
  assert.equal(back.resources[0].name,'srv');assert.equal(back.budget,500);
  assert.equal((await store.findUserByEmail('WS@example.com')).id,'u_test1');
});

test('SigV4: deterministic, 64-hex signature, date-sensitive',()=>{
  const base={method:'POST',service:'ce',region:'us-east-1',host:'ce.us-east-1.amazonaws.com',path:'/',headers:{'content-type':'application/x-amz-json-1.1'},body:'{}',accessKey:'AKIDEXAMPLE',secretKey:'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY'};
  const a=signAws({...base,date:new Date('2026-12-27T00:00:00.000Z')});
  const b=signAws({...base,date:new Date('2026-12-27T00:00:00.000Z')});
  assert.equal(a.signature,b.signature);
  assert.match(a.signature,/^[0-9a-f]{64}$/);
  assert.match(a.headers.Authorization,/AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261227\/us-east-1\/ce\/aws4_request/);
  assert.match(a.canonicalRequest,/POST\n\/\n\ncontent-type:application\/x-amz-json-1\.1\nhost:ce\.us-east-1\.amazonaws\.com/);
  const c=signAws({...base,date:new Date('2026-12-28T00:00:00.000Z')});
  assert.notEqual(c.signature,a.signature);
});

test('cloud: no credentials → needs-credentials, never a fake live connection',async()=>{
  const st=cloudStatus();
  assert.equal(st.aws.configured,false);assert.deepEqual(st.aws.missing,['AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY']);
  assert.equal(st.azure.configured,false);assert.equal(st.gcp.configured,false);
  for(const fn of [awsSync,azureSync,gcpSync]){
    const r=await fn();
    assert.equal(r.ok,false);assert.equal(r.status,'needs-credentials');assert.ok(r.missing.length>0);
  }
});

test('remediation: dry-run plans without calling AWS; fake ids refused',async()=>{
  process.env.AWS_ACCESS_KEY_ID='AKIDEXAMPLE';
  process.env.AWS_SECRET_ACCESS_KEY='wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY';
  try{
    const plan=await remediate({provider:'aws',action:'stop-instance',resourceId:'i-0abc1234def56789',dryRun:true,confirm:false});
    assert.equal(plan.ok,true);assert.equal(plan.dryRun,true);assert.equal(plan.plan.action,'stop-instance');
    const fake=await remediate({provider:'aws',action:'stop-instance',resourceId:'api-prod-2-oversized',dryRun:true,confirm:false});
    assert.equal(fake.ok,false);assert.match(fake.error,/real EC2 instance id/);
    const gcp=await remediate({provider:'gcp',action:'stop-instance',resourceId:'i-0abc1234def56789'});
    assert.equal(gcp.ok,false);assert.match(gcp.error,/AWS only/);
  }finally{delete process.env.AWS_ACCESS_KEY_ID;delete process.env.AWS_SECRET_ACCESS_KEY}
  // Dry-run planning works with no credentials at all (it calls nothing);
  // only real execution needs them.
  const noCreds=await remediate({provider:'aws',action:'stop-instance',resourceId:'i-0abc1234def56789',dryRun:true,confirm:false});
  assert.equal(noCreds.ok,true);assert.equal(noCreds.dryRun,true);
  const noCredsExec=await remediate({provider:'aws',action:'stop-instance',resourceId:'i-0abc1234def56789',dryRun:false,confirm:true});
  assert.equal(noCredsExec.ok,false);assert.equal(noCredsExec.status,'needs-credentials');
});

test('HTTP: full account flow — signup, workspace persist, scans, logout',async()=>{
  await withServer(async(base)=>{
    const h=await (await fetch(base+'/api/health')).json();
    assert.equal(h.version,'1.2.0');assert.equal(h.auth,true);
    assert.equal(h.persistence.kind,'file');assert.equal(h.persistence.ephemeral,false);
    assert.equal(h.cloud.aws,false);
    // unauthenticated workspace is refused
    const anon=await fetch(base+'/api/workspace');assert.equal(anon.status,401);
    const s=await post(base,'/api/auth/signup',{email:'live@example.com',password:'supersecret1',name:'Live'});
    assert.equal(s.r.status,201);assert.equal(s.j.user.email,'live@example.com');
    const ck=cookieOf(s.r);assert.match(ck,/bs_session=/);
    const me=await (await fetch(base+'/api/auth/me',{headers:{Cookie:ck}})).json();
    assert.equal(me.user.email,'live@example.com');
    const put=await post(base,'/api/workspace',{resources:SAMPLE,budget:12000,done:{}},ck,'PUT');
    assert.equal(put.r.status,200);assert.equal(put.j.workspace.budget,12000);
    const got=await (await fetch(base+'/api/workspace',{headers:{Cookie:ck}})).json();
    assert.equal(got.workspace.resources.length,SAMPLE.length);
    // server-side scan snapshot
    const csv='name,provider,service,env,monthlyCost,cpu\nsrv-9,AWS,EC2 Compute,production,900,2';
    const sc=await post(base,'/api/scans',{csv,budget:12000},ck);
    assert.equal(sc.r.status,201);assert.equal(sc.j.summary.resourceCount,1);assert.equal(sc.j.scan.provider,'AWS');
    const list=await (await fetch(base+'/api/scans',{headers:{Cookie:ck}})).json();
    assert.equal(list.scans.length,1);assert.equal(list.scans[0].provider,'AWS');
    // Slack test alert without webhook: preview only, nothing sent
    const ta=await post(base,'/api/integrations/slack/test-alert',{resources:SAMPLE,budget:10000},ck);
    assert.equal(ta.j.ok,true);assert.equal(ta.j.sent,false);assert.match(ta.j.preview.text,/BillShield alert/);
    // sync without credentials: honest failure, no fake rows
    const sy=await post(base,'/api/integrations/aws/sync',{},ck);
    assert.equal(sy.r.status,400);assert.equal(sy.j.status,'needs-credentials');
    // remediation dry-run over HTTP (fake creds set so it reaches the planner)
    process.env.AWS_ACCESS_KEY_ID='AKIDEXAMPLE';process.env.AWS_SECRET_ACCESS_KEY='wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY';
    try{
      const rem=await post(base,'/api/remediate',{provider:'aws',action:'stop-instance',resourceId:'i-0abc1234def56789',dryRun:true},ck);
      assert.equal(rem.j.ok,true);assert.equal(rem.j.dryRun,true);
    }finally{delete process.env.AWS_ACCESS_KEY_ID;delete process.env.AWS_SECRET_ACCESS_KEY}
    const out=await fetch(base+'/api/auth/logout',{method:'POST',headers:{Cookie:ck}});
    assert.equal(out.status,200);
    const me2=await (await fetch(base+'/api/auth/me',{headers:{Cookie:ck}})).json();
    assert.equal(me2.user,null);
  });
});
