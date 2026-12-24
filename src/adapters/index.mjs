// BillShield adapters — backend-ready integration layer (v1.1.0).
// Today every adapter is a MOCK: no credentials are stored, no live cloud or
// Slack calls are made. To go live, replace one adapter's methods with real
// SDK calls — the server routes and the client contract stay unchanged.
// Adapter contract: { id, name, kind, connect(config) -> {ok, detail},
//   disconnect() -> {ok}, testAlert(analysis, budget) -> {ok, preview} }
import {INTEGRATIONS,slackAlertPreview} from '../engine.mjs';
const connected=new Map(); // in-memory demo state; a real backend persists this per workspace
function mock(id){const def=INTEGRATIONS.find(i=>i.id===id);if(!def)return null;
  return{id:def.id,name:def.name,kind:def.kind,icon:def.icon,desc:def.desc,setup:def.setup,
    connected:connected.has(id),
    connect(config={}){connected.set(id,{at:new Date().toISOString(),config:Object.keys(config)});return{ok:true,detail:`${def.name} connected (demo — no real credentials used).`}},
    disconnect(){connected.delete(id);return{ok:true,detail:`${def.name} disconnected (demo).`}},
    testAlert(analysis,budget){if(def.kind!=='alert')return{ok:false,error:'Only alert integrations send test alerts.'};
      return{ok:true,preview:slackAlertPreview(analysis,budget),note:'Demo preview only — nothing was sent to Slack.'}}}}
export function listIntegrations(){return INTEGRATIONS.map(i=>{const a=mock(i.id);return{id:a.id,name:a.name,kind:a.kind,icon:a.icon,desc:a.desc,setup:a.setup,connected:a.connected}})}
export function getAdapter(id){return mock(id)}
export function testAlert(id,analysis,budget){const a=mock(id);if(!a)return{ok:false,error:'Unknown integration: '+id};return a.testAlert(analysis,budget)}
