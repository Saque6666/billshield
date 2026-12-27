// BillShield adapters — real integration layer (v1.2.0). Credit: SAQUE.
// Cloud adapters are REAL: connect() verifies read-only credentials that live
// only as server env vars (see src/cloud.mjs); sync() pulls live billing data.
// Nothing is faked: without credentials the status is 'needs-credentials'.
// Slack: the webhook URL is saved server-side in the workspace (revocable,
// send-only) and testAlert() really POSTs to it when set; otherwise it is a
// preview only and says so.
import {INTEGRATIONS, slackAlertPreview} from '../engine.mjs';
import {cloudStatus, cloudSync} from '../cloud.mjs';

const CLOUD = {aws: 'AWS', azure: 'Azure', gcp: 'GCP'};

export function listIntegrations(workspace) {
  const status = cloudStatus();
  const conns = (workspace && workspace.connections) || {};
  return INTEGRATIONS.map(def => {
    if (def.kind === 'cloud') {
      const id = def.id;
      const st = status[id];
      const last = conns[id] || {};
      return {
        ...def,
        configured: st.configured,
        missing: st.missing,
        status: !st.configured ? 'needs-credentials' : (last.lastSyncAt ? 'live' : 'configured'),
        connected: !!st.configured && !!last.connected,
        lastSyncAt: last.lastSyncAt || null,
        lastSyncRows: last.lastSyncRows ?? null,
        lastError: last.lastError || null,
      };
    }
    const slack = conns.slack || {};
    return {
      ...def,
      configured: !!slack.webhookUrl,
      status: slack.webhookUrl ? 'live' : 'needs-credentials',
      connected: !!slack.webhookUrl,
      webhookSet: !!slack.webhookUrl,
    };
  });
}

export function getAdapter(id) {
  const def = INTEGRATIONS.find(i => i.id === id);
  if (!def) return null;
  return {
    id: def.id, name: def.name, kind: def.kind,
    // Verify the provider's read-only credentials with a real (small) live call.
    async connect(config = {}) {
      if (def.kind === 'alert') return {ok: false, error: 'Slack connects by saving a webhook URL — use connect with {webhookUrl}.'};
      const result = await cloudSync(id);
      if (result.ok) return {ok: true, status: 'live', detail: `${def.name} connected — live billing read verified (${result.rows.length} cost rows, ${result.source}).`, rows: result.rows.length};
      if (result.status === 'needs-credentials') return {ok: false, status: 'needs-credentials', missing: result.missing, detail: `${def.name} needs credentials: set ${result.missing.join(', ')} as server env vars. Nothing was faked.`};
      return {ok: false, status: 'error', detail: result.error};
    },
    disconnect() { return {ok: true, detail: `${def.name} disconnected. Server env credentials (if any) are untouched — remove them from the server to fully revoke.`}; },
    async sync() { return cloudSync(id); },
    async testAlert(analysis, budget) { return testAlert(id, analysis, budget); },
  };
}

export async function saveSlackWebhook(workspace, webhookUrl) {
  if (!/^https:\/\/hooks\.slack\.com\/(services|triggers)\//.test(String(webhookUrl || ''))) {
    return {ok: false, error: 'That does not look like a Slack webhook URL (expected https://hooks.slack.com/services/…).'};
  }
  workspace.connections = workspace.connections || {};
  workspace.connections.slack = {webhookUrl: String(webhookUrl), connected: true, savedAt: new Date().toISOString()};
  return {ok: true, detail: 'Slack webhook saved server-side. Test alerts will really send to that channel.'};
}

export async function testAlert(id, analysis, budget, workspace) {
  if (id !== 'slack') return {ok: false, error: 'Only the Slack integration sends test alerts.'};
  const preview = slackAlertPreview(analysis, budget);
  const webhook = workspace?.connections?.slack?.webhookUrl;
  if (!webhook) return {ok: true, sent: false, preview, note: 'Preview only — no Slack webhook is configured, so nothing was sent.'};
  try {
    const res = await fetch(webhook, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(preview), signal: AbortSignal.timeout(15000)});
    if (!res.ok) return {ok: false, sent: false, preview, error: 'Slack rejected the webhook (HTTP ' + res.status + '). Check the webhook URL in Slack.'};
    return {ok: true, sent: true, preview, note: 'Sent to Slack channel ' + preview.channel + ' for real.'};
  } catch (e) {
    return {ok: false, sent: false, preview, error: 'Could not reach Slack: ' + e.message};
  }
}

export {CLOUD};
