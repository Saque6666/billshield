// BillShield real cloud ingestion v1.2.0 — read-only, credentialed, honest.
// Credit: SAQUE. Zero dependencies: AWS Signature V4 is implemented with
// node:crypto, Azure/GCP use fetch + JWT. Credentials come ONLY from server
// environment variables — never from the browser, never stored in the DB,
// never logged. When the env vars are missing an adapter returns
// {ok:false, status:'needs-credentials', missing:[...]} — it NEVER pretends
// a live connection. When creds are present but wrong, the provider's real
// error is returned. Cost rows from live APIs carry no utilisation data, so
// they are labelled utilisation:'unknown' and the waste engine can only flag
// egress/untagged on them — idle/oversized detection needs a CUR/CSV export
// with utilisation columns (see the Scan page).
import crypto from 'node:crypto';

const jsonFetch = async (url, opts = {}) => {
  const res = await fetch(url, {...opts, signal: AbortSignal.timeout(20000)});
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* non-JSON error body */ }
  if (!res.ok) {
    const msg = body?.error?.message || body?.message || body?.error_description || text.slice(0, 300) || ('HTTP ' + res.status);
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return body;
};
const ymd = d => d.toISOString().slice(0, 10);

// ------------------------------------------------------------ AWS SigV4
export function signAws({method = 'GET', service, region, host, path = '/', query = {}, headers = {}, body = '', accessKey, secretKey, sessionToken, date = new Date()}) {
  const amzDate = date.toISOString().replace(/[:-]/g, '').replace(/\.\d+/, '');
  const dateStamp = amzDate.slice(0, 8);
  const qs = Object.keys(query).sort().map(k => encodeURIComponent(k) + '=' + encodeURIComponent(query[k])).join('&');
  const hdrs = {...headers, host, 'x-amz-date': amzDate};
  if (sessionToken) hdrs['x-amz-security-token'] = sessionToken;
  const signed = Object.keys(hdrs).map(h => h.toLowerCase()).sort();
  const canonicalHeaders = signed.map(h => h + ':' + String(hdrs[h]).trim().replace(/\s+/g, ' ') + '\n').join('');
  const payloadHash = crypto.createHash('sha256').update(body).digest('hex');
  const canonicalRequest = [method, path, qs, canonicalHeaders, signed.join(';'), payloadHash].join('\n');
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, crypto.createHash('sha256').update(canonicalRequest).digest('hex')].join('\n');
  const hmac = (key, v) => crypto.createHmac('sha256', key).update(v).digest();
  const kSigning = hmac(hmac(hmac(hmac('AWS4' + secretKey, dateStamp), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  return {
    headers: {...hdrs, Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${signature}`},
    canonicalRequest, stringToSign, signature,
  };
}
async function awsPost({service, region, host, path, target, body, contentType}) {
  const {AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_SESSION_TOKEN} = process.env;
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  const headers = {'content-type': contentType || 'application/x-amz-json-1.1'};
  if (target) headers['x-amz-target'] = target;
  const signed = signAws({method: 'POST', service, region, host, path, headers, body: payload, accessKey: AWS_ACCESS_KEY_ID, secretKey: AWS_SECRET_ACCESS_KEY, sessionToken: AWS_SESSION_TOKEN});
  const res = await fetch(`https://${host}${path}`, {method: 'POST', headers: signed.headers, body: payload, signal: AbortSignal.timeout(20000)});
  const text = await res.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* XML (EC2) or plain error */ }
  if (!res.ok) {
    const msg = parsed?.message || parsed?.__type || text.slice(0, 300) || ('HTTP ' + res.status);
    const err = new Error(String(msg));
    err.status = res.status;
    throw err;
  }
  return {parsed, text};
}

// ------------------------------------------------------------- provider status
export function cloudStatus() {
  const missing = (keys) => keys.filter(k => !process.env[k]);
  return {
    aws: {configured: missing(['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']).length === 0, missing: missing(['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'])},
    azure: {configured: missing(['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'AZURE_SUBSCRIPTION_ID']).length === 0, missing: missing(['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'AZURE_SUBSCRIPTION_ID'])},
    gcp: {configured: missing(['GCP_SERVICE_ACCOUNT_JSON', 'GCP_BILLING_TABLE']).length === 0, missing: missing(['GCP_SERVICE_ACCOUNT_JSON', 'GCP_BILLING_TABLE'])},
  };
}
const needs = (provider, missing) => ({
  ok: false, status: 'needs-credentials', provider,
  missing,
  setup: 'Set these server environment variables (never in the browser): ' + missing.join(', ') + '. See docs/BACKEND.md.',
});

// ------------------------------------------------------------- AWS Cost Explorer
export async function awsSync() {
  const st = cloudStatus().aws;
  if (!st.configured) return needs('AWS', st.missing);
  const region = process.env.AWS_REGION || 'us-east-1';
  const end = new Date();
  const start = new Date(Date.now() - 30 * 864e5);
  try {
    const {parsed} = await awsPost({
      service: 'ce', region: 'us-east-1', host: 'ce.us-east-1.amazonaws.com', path: '/',
      target: 'AWSInsightsIndexService.GetCostAndUsage',
      body: {TimePeriod: {Start: ymd(start), End: ymd(end)}, Granularity: 'MONTHLY', Metrics: ['UnblendedCost'], GroupBy: [{Type: 'DIMENSION', Key: 'SERVICE'}]},
    });
    const groups = parsed?.ResultsByTime?.[0]?.Groups || [];
    const rows = groups
      .map((g, i) => ({
        id: 'aws-ce-' + (i + 1),
        name: (g.Keys && g.Keys[0]) || 'AWS service',
        provider: 'AWS', service: (g.Keys && g.Keys[0]) || 'AWS service',
        env: 'production', monthlyCost: Math.round(Number(g.Metrics?.UnblendedCost?.Amount || 0) * 100) / 100,
        cpu: null, gpu: null, idleDays: 0, attached: true, tagged: true, owner: 'AWS account', region, utilisation: 'unknown',
      }))
      .filter(r => r.monthlyCost > 0);
    return {ok: true, status: 'live', provider: 'AWS', source: 'Cost Explorer GetCostAndUsage (last 30 days, by service)', rows, fetchedAt: new Date().toISOString()};
  } catch (e) {
    return {ok: false, status: 'error', provider: 'AWS', error: 'AWS Cost Explorer call failed: ' + e.message};
  }
}

// ------------------------------------------------------- Azure Cost Management
export async function azureSync() {
  const st = cloudStatus().azure;
  if (!st.configured) return needs('Azure', st.missing);
  const {AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET, AZURE_SUBSCRIPTION_ID} = process.env;
  try {
    const token = await jsonFetch(`https://login.microsoftonline.com/${AZURE_TENANT_ID}/oauth2/v2.0/token`, {
      method: 'POST', headers: {'content-type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({grant_type: 'client_credentials', client_id: AZURE_CLIENT_ID, client_secret: AZURE_CLIENT_SECRET, scope: 'https://management.azure.com/.default'}),
    });
    const data = await jsonFetch(`https://management.azure.com/subscriptions/${AZURE_SUBSCRIPTION_ID}/providers/Microsoft.CostManagement/query?api-version=2023-11-01`, {
      method: 'POST', headers: {authorization: `Bearer ${token.access_token}`, 'content-type': 'application/json'},
      body: JSON.stringify({type: 'ActualCost', timeframe: 'MonthToDate', dataset: {granularity: 'Monthly', aggregation: {totalCost: {name: 'Cost', function: 'Sum'}}, grouping: [{type: 'Dimension', name: 'ServiceName'}, {type: 'Dimension', name: 'ResourceId'}]}}),
    });
    const cols = (data.properties?.columns || []).map(c => c.name);
    const ci = cols.indexOf('Cost'), si = cols.indexOf('ServiceName'), ri = cols.indexOf('ResourceId');
    const rows = (data.properties?.rows || [])
      .map((r, i) => {
        const resourceId = ri >= 0 ? String(r[ri] || '') : '';
        return {
          id: 'az-cm-' + (i + 1),
          name: resourceId.split('/').pop() || (si >= 0 ? String(r[si]) : 'Azure resource'),
          provider: 'Azure', service: si >= 0 ? String(r[si]) : 'Azure service',
          env: 'production', monthlyCost: Math.round(Number(r[ci] || 0) * 100) / 100,
          cpu: null, gpu: null, idleDays: 0, attached: true, tagged: true, owner: 'Azure subscription', region: 'global', utilisation: 'unknown',
        };
      })
      .filter(r => r.monthlyCost > 0);
    return {ok: true, status: 'live', provider: 'Azure', source: 'Cost Management query API (month to date, by service + resource)', rows, fetchedAt: new Date().toISOString()};
  } catch (e) {
    return {ok: false, status: 'error', provider: 'Azure', error: 'Azure Cost Management call failed: ' + e.message};
  }
}

// ------------------------------------------------------------ GCP BigQuery billing
export async function gcpSync() {
  const st = cloudStatus().gcp;
  if (!st.configured) return needs('GCP', st.missing);
  try {
    const sa = JSON.parse(process.env.GCP_SERVICE_ACCOUNT_JSON);
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({alg: 'RS256', typ: 'JWT', kid: sa.private_key_id})).toString('base64url');
    const claims = Buffer.from(JSON.stringify({iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: 'https://oauth2.googleapis.com/token', exp: now + 3600, iat: now})).toString('base64url');
    const input = header + '.' + claims;
    const sig = crypto.sign('sha256', Buffer.from(input), sa.private_key).toString('base64url');
    const token = await jsonFetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: {'content-type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: input + '.' + sig}),
    });
    const table = process.env.GCP_BILLING_TABLE;
    const project = sa.project_id;
    const data = await jsonFetch(`https://bigquery.googleapis.com/bigquery/v2/projects/${project}/queries`, {
      method: 'POST', headers: {authorization: `Bearer ${token.access_token}`, 'content-type': 'application/json'},
      body: JSON.stringify({useLegacySql: false, query: `SELECT service.description AS service, project.id AS project, location.location AS location, SUM(cost) AS cost FROM \`${table}\` WHERE usage_start_time >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY) GROUP BY service, project, location ORDER BY cost DESC LIMIT 500`}),
    });
    const fields = (data.schema?.fields || []).map(f => f.name);
    const rows = (data.rows || [])
      .map((r, i) => {
        const v = {};
        r.f.forEach((cell, j) => { v[fields[j]] = cell.v; });
        return {
          id: 'gcp-bq-' + (i + 1),
          name: String(v.service || 'GCP service'),
          provider: 'GCP', service: String(v.service || 'GCP service'),
          env: 'production', monthlyCost: Math.round(Number(v.cost || 0) * 100) / 100,
          cpu: null, gpu: null, idleDays: 0, attached: true, tagged: true,
          owner: String(v.project || 'GCP project'), region: String(v.location || 'global'), utilisation: 'unknown',
        };
      })
      .filter(r => r.monthlyCost > 0);
    return {ok: true, status: 'live', provider: 'GCP', source: 'BigQuery billing export (last 30 days, by service)', rows, fetchedAt: new Date().toISOString()};
  } catch (e) {
    return {ok: false, status: 'error', provider: 'GCP', error: 'GCP billing export call failed: ' + e.message};
  }
}

export async function cloudSync(provider) {
  if (provider === 'aws') return awsSync();
  if (provider === 'azure') return azureSync();
  if (provider === 'gcp') return gcpSync();
  return {ok: false, status: 'error', provider, error: 'Unknown cloud provider: ' + provider};
}

// ------------------------------------------------- real remediation (AWS, gated)
// Only two reversible, low-risk actions exist, and both are DRY-RUN unless the
// caller passes confirm:true. BillShield never deletes anything. The resource
// id must be a real AWS id (i-… for stop, i-/vol-/snap-… for tag) — a sample
// or CSV-only resource id is refused, never executed against a lookalike.
export async function remediate({provider, action, resourceId, tag, dryRun = true, confirm = false}) {
  if (provider !== 'aws') return {ok: false, error: 'Remediation is implemented for AWS only so far. Azure/GCP remediation is a future step.'};
  // Validate the action + id BEFORE the credentials check, so a dry-run plan
  // (and a refusal for a fake id) works even before credentials are wired.
  const region = process.env.AWS_REGION || 'us-east-1';
  let params;
  if (action === 'stop-instance') {
    if (!/^i-[0-9a-f]{8,}$/.test(String(resourceId || ''))) return {ok: false, error: 'stop-instance needs a real EC2 instance id (i-…). Sample/CSV resource names are never executed.'};
    params = {Action: 'StopInstances', Version: '2016-11-15', 'InstanceId.1': resourceId};
  } else if (action === 'tag') {
    if (!/^(i|vol|snap)-[0-9a-f]{8,}$/.test(String(resourceId || ''))) return {ok: false, error: 'tag needs a real AWS resource id (i-…, vol-…, snap-…).'};
    const [k, v] = String(tag || 'Owner=BillShield').split('=');
    params = {Action: 'CreateTags', Version: '2016-11-15', 'ResourceId.1': resourceId, 'Tag.1.Key': k || 'Owner', 'Tag.1.Value': v || 'BillShield'};
  } else {
    return {ok: false, error: 'Unknown remediation action: ' + action + '. Supported: stop-instance, tag.'};
  }
  const plan = {provider: 'aws', action, resourceId, region, params};
  if (dryRun || !confirm) return {ok: true, dryRun: true, plan, message: 'Dry run — nothing was executed. Pass confirm:true to execute for real.'};
  const st = cloudStatus().aws;
  if (!st.configured) return {ok: false, status: 'needs-credentials', missing: st.missing, error: 'AWS credentials are not configured on the server.'};
  try {
    const body = new URLSearchParams(params).toString();
    const {text} = await awsPost({service: 'ec2', region, host: `ec2.${region}.amazonaws.com`, path: '/', body, contentType: 'application/x-www-form-urlencoded; charset=utf-8'});
    if (/<Error>/.test(text)) {
      const m = text.match(/<Message>([^<]*)<\/Message>/);
      return {ok: false, error: 'AWS refused the remediation: ' + (m ? m[1] : text.slice(0, 200))};
    }
    return {ok: true, dryRun: false, plan, message: 'Executed against AWS EC2.', awsResponse: text.slice(0, 500)};
  } catch (e) {
    return {ok: false, error: 'AWS remediation call failed: ' + e.message};
  }
}
