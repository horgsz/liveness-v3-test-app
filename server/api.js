// JSON API used by the page, using credentials from environments.json.
//
// Liveness V3 (LV3), needs livenessApi credentials on the LV3 environment:
//   POST /api/session                new LV3 session                      { liveness_env }
// Engine API (EAPI), optional, needs an engineApi environment plus livenessApi and engineApiName on the LV3 environment:
//   POST /api/engine-api/session     new EAPI session and new LV3 session { liveness_env, engine_api_env }
//   POST /api/engine-api/upload      waits for the LV3 video, then EAPI /v4.3/upload_liveness
//   POST /api/engine-api/result      EAPI /v4.3/liveness_result with ignore_device_behaviour left out, true, false or another value
// Other:
//   GET  /api/config                 environments (no secrets) and any problems with environments.json
//   POST /api/log                    appends one row to results/test-results.csv
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');

const RESULTS_FILE = path.join(__dirname, '..', 'results', 'test-results.csv');
const RESULT_COLUMNS = ['time', 'client_ip', 'protocol', 'event', 'result', 'ms', 'env', 'csp', 'device_behaviour', 'device', 'os', 'browser', 'engine', 'session_id', 'detail', 'ua', 'sdk_version'];

// Columns are only ever added at the end, so older rows stay aligned; this brings an older file's header up to date.
function ensureResultsHeader() {
    const header = RESULT_COLUMNS.join(',');
    if (!fs.existsSync(RESULTS_FILE)) return fs.writeFileSync(RESULTS_FILE, header + '\n');
    const text = fs.readFileSync(RESULTS_FILE, 'utf8');
    const firstLine = text.slice(0, text.indexOf('\n'));
    if (firstLine !== header && header.startsWith(firstLine)) fs.writeFileSync(RESULTS_FILE, header + text.slice(firstLine.length));
}
const LIVENESS_ID = '1';
const UUID = /^[0-9a-f-]{36}$/i;

const fail = (message, code = 400) => Object.assign(new Error(message), { code });

const tokens = {};
async function cachedToken(key, fetchToken) {
    const t = tokens[key];
    if (t && t.expires > Date.now()) return t.value;
    const { value, ttl } = await fetchToken();
    tokens[key] = { value, expires: Date.now() + (ttl - 60) * 1000 };
    return value;
}
const credKey = (...parts) => crypto.createHash('sha256').update(parts.join('\n')).digest('hex');

/* ==================== Engine API (EAPI) ==================== */

const engineApiToken = (eapiEnv) =>
    cachedToken(`eapi:${credKey(eapiEnv.url, eapiEnv.clientId, eapiEnv.clientSecret)}`, async () => {
        // Some Engine API environments reject a bodyless POST without Content-Length, hence body: ''.
        const res = await fetch(`${eapiEnv.url}/oauth2`, {
            method: 'POST',
            headers: { client_id: eapiEnv.clientId, client_secret: eapiEnv.clientSecret, grant_type: 'client_credentials' },
            body: '',
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.token) throw fail(`Engine API sign-in failed for ${eapiEnv.name} (HTTP ${res.status}). Check clientId and clientSecret in the engineApi section of environments.json. ${json.message || ''}`.trim(), 502);
        return { value: json.token, ttl: Number(json.expires_in) || 3600 };
    });

/* ==================== Liveness V3 (LV3) ==================== */
const livenessToken = (lv3Env) =>
    cachedToken(`lv3:${credKey(lv3Env.livenessApi.oauthUrl, lv3Env.livenessApi.apiKey)}`, async () => {
        const res = await fetch(`${lv3Env.livenessApi.oauthUrl}?grant_type=client_credentials`, {
            method: 'POST',
            headers: { Authorization: `Basic ${lv3Env.livenessApi.apiKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.access_token) throw fail(`Liveness V3 API sign-in failed for ${lv3Env.name} (HTTP ${res.status}). Check livenessApi in environments.json.`, 502);
        return { value: json.access_token, ttl: Number(json.expires_in) || 3600 };
    });

function lv3EnvWithApi(id) {
    const lv3Env = config.find('livenessV3', id);
    if (!lv3Env.livenessApi) throw fail(`${lv3Env.name} has no livenessApi credentials in environments.json, so sessions can't be created for it. Enter a session ID instead.`);
    return lv3Env;
}

async function createLivenessSession(lv3Env) {
    const txId = crypto.randomUUID();
    const res = await fetch(`${lv3Env.livenessApi.url}/session`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${await livenessToken(lv3Env)}`, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ tx_id: txId }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.session_id) throw fail(`Creating a Liveness V3 session on ${lv3Env.name} failed (HTTP ${res.status}).`, 502);
    return { session_id: json.session_id, tx_id: txId };
}

async function getLivenessSession(lv3Env, sessionId) {
    const res = await fetch(`${lv3Env.livenessApi.url}/session/${encodeURIComponent(sessionId)}?device-behavior=enabled`, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${await livenessToken(lv3Env)}` },
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
}

// The Liveness API only exposes the video once the session is finalised; the Engine API upload fails without it.
async function waitForVideo(lv3Env, sessionId, timeoutMs = 45000) {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
        const s = await getLivenessSession(lv3Env, sessionId);
        if (s.body && s.body.video && s.body.video.url) return s;
        await new Promise((r) => setTimeout(r, 2000));
    }
    throw fail('The Liveness V3 session video was still not ready after 45 seconds.', 504);
}

const ROUTES = {
    'GET /api/config': (_b, ctx) => config.publicConfig(ctx.lanUrls),

    // LV3 only
    'POST /api/session': async (b) => createLivenessSession(lv3EnvWithApi(b.liveness_env)),

    // EAPI (optional)

    'POST /api/engine-api/session': async (b) => {
        const lv3Env = lv3EnvWithApi(b.liveness_env);
        if (!lv3Env.engineApiName) throw fail(`${lv3Env.name} needs engineApiName in environments.json to be used with the Engine API.`);
        const eapiEnv = config.find('engineApi', b.engine_api_env);
        const res = await fetch(`${eapiEnv.url}/create_session`, { method: 'POST', headers: { Authorization: await engineApiToken(eapiEnv) }, body: '' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.session_id) throw fail(`Creating an Engine API session on ${eapiEnv.name} failed (HTTP ${res.status}). ${json.message || ''}`.trim(), 502);
        const lvSession = await createLivenessSession(lv3Env);
        return { eapi_session_id: json.session_id, lv3_session_id: lvSession.session_id, tx_id: lvSession.tx_id };
    },

    'POST /api/engine-api/upload': async (b) => {
        if (!UUID.test(b.eapi_session_id || '') || !UUID.test(b.lv3_session_id || '')) throw fail('Invalid session IDs.');
        const lv3Env = lv3EnvWithApi(b.liveness_env);
        const eapiEnv = config.find('engineApi', b.engine_api_env);
        const session = await waitForVideo(lv3Env, b.lv3_session_id);
        const form = new FormData();
        form.append('liveness_id', LIVENESS_ID);
        form.append('id', b.lv3_session_id);
        // EAPI fetches the video from LV3 itself, using the LV3 environment's name and credentials.
        form.append('api', lv3Env.engineApiName);
        form.append('api_key', lv3Env.livenessApi.apiKey);
        const res = await fetch(`${eapiEnv.url}/v4.3/upload_liveness`, {
            method: 'POST',
            headers: { Authorization: await engineApiToken(eapiEnv), session_id: b.eapi_session_id },
            body: form,
        });
        return {
            status: res.status,
            body: await res.json().catch(() => ({})),
            // The Liveness API leaves this field out when the device passed.
            device_behaviour: session.body.device_behaviour_engine_result || 'passed',
        };
    },

    'POST /api/engine-api/result': async (b) => {
        if (!UUID.test(b.eapi_session_id || '')) throw fail('Invalid Engine API session ID.');
        if (typeof b.ignore !== 'string' || b.ignore.length > 20) throw fail('Invalid ignore_device_behaviour value.');
        const eapiEnv = config.find('engineApi', b.engine_api_env);
        const qs = new URLSearchParams({ liveness_id: LIVENESS_ID });
        if (b.ignore !== 'omit') qs.set('ignore_device_behaviour', b.ignore);
        const urlPath = `/v4.3/liveness_result?${qs}`;
        const res = await fetch(`${eapiEnv.url}${urlPath}`, {
            method: 'POST',
            headers: { Authorization: await engineApiToken(eapiEnv), session_id: b.eapi_session_id },
            body: '',
        });
        const body = await res.json().catch(() => ({}));
        // Presigned file URLs are long and not useful here.
        if (Array.isArray(body.files)) body.files = body.files.map((f) => ({ ...f, value: /^https?:/.test(f.value || '') ? '(presigned url)' : f.value }));
        return { status: res.status, request: `POST ${urlPath}`, body };
    },

    'POST /api/log': async (b, ctx) => {
        const csvCell = (v) => {
            const s = String(v == null ? '' : v);
            return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const row = { ...b, time: new Date().toISOString(), client_ip: ctx.ip, protocol: ctx.protocol };
        fs.mkdirSync(path.dirname(RESULTS_FILE), { recursive: true });
        ensureResultsHeader();
        fs.appendFileSync(RESULTS_FILE, RESULT_COLUMNS.map((c) => csvCell(row[c])).join(',') + '\n');
        console.log(`RUN  ${row.device}/${row.browser}  env=${row.env}  ${row.event}: ${row.result}  ${row.ms}ms  ${row.detail || ''}`);
        return { ok: true };
    },
};

function readJson(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        req.on('data', (c) => {
            body += c;
            if (body.length > 20000) req.destroy();
        });
        req.on('end', () => {
            try {
                resolve(body ? JSON.parse(body) : {});
            } catch (e) {
                reject(fail('Request body is not valid JSON.'));
            }
        });
        req.on('error', reject);
    });
}

function handle(req, res, pathname, ctx) {
    if (!pathname.startsWith('/api/')) return false;
    const route = ROUTES[`${req.method} ${pathname}`];
    const send = (code, obj) => res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(obj));
    if (!route) {
        send(404, { error: 'Not found' });
        return true;
    }
    (async () => {
        const out = await route(req.method === 'POST' ? await readJson(req) : {}, ctx);
        if (pathname !== '/api/log' && pathname !== '/api/config') console.log(`API  ${pathname}  ${JSON.stringify(out).slice(0, 200)}`);
        send(200, out);
    })().catch((err) => {
        console.error(`API  ${pathname} failed: ${err.message}`);
        send(err.code || 502, { error: err.message });
    });
    return true;
}

module.exports = { handle };
