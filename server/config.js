// Loads environments.json. Read on every request, so edits apply without restarting the server.
// Secrets stay on the server: publicConfig() is the only view sent to the browser.
//
// The file has two lists:
//   livenessV3  Liveness V3 (LV3) environments. Required: at least one.
//   engineApi   Engine API (EAPI) environments. Optional: only needed to show results from the Engine API.
// The older key names ("liveness" and "api") are still accepted.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CONFIG_FILE = path.join(ROOT, 'environments.json');
const EXAMPLE_FILE = path.join(ROOT, 'environments.example.json');

function ensureConfigFile() {
    if (fs.existsSync(CONFIG_FILE)) return false;
    fs.copyFileSync(EXAMPLE_FILE, CONFIG_FILE);
    return true;
}

// Empty strings and template placeholders like "<client id>" count as not set.
const isSet = (v) => typeof v === 'string' && v.trim() !== '' && !/^<.*>$/.test(v.trim());
const trimSlash = (u) => u.replace(/\/+$/, '');

function readRaw() {
    if (!fs.existsSync(CONFIG_FILE)) return { raw: {}, problems: ['environments.json is missing. Copy environments.example.json to environments.json.'] };
    try {
        return { raw: JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')), problems: [] };
    } catch (err) {
        return { raw: {}, problems: [`environments.json is not valid JSON: ${err.message}`] };
    }
}

// ---------- Liveness V3 (LV3) ----------
function loadLivenessV3(list, problems) {
    const out = [];
    list.forEach((e, i) => {
        const label = `Liveness V3 environment "${(e && e.name) || i + 1}"`;
        if (!e || !isSet(e.id) || !isSet(e.name) || !isSet(e.engineUrl)) return problems.push(`${label} needs an id, name and engineUrl.`);
        if (out.some((o) => o.id === e.id.trim())) return problems.push(`${label}: the id "${e.id}" is used twice.`);

        // Liveness API credentials (optional). Without them, the user pastes their own session ID.
        const a = e.livenessApi || e.api || {};
        const apiKey = isSet(a.apiKey) ? a.apiKey.trim() : isSet(a.clientId) && isSet(a.clientSecret) ? Buffer.from(`${a.clientId.trim()}:${a.clientSecret.trim()}`).toString('base64') : null;
        const hasAnyCredential = [a.apiKey, a.clientId, a.clientSecret].some(isSet);
        let livenessApi = null;
        if (hasAnyCredential) {
            const need = [];
            if (!isSet(a.url)) need.push('livenessApi.url');
            if (!isSet(a.oauthUrl)) need.push('livenessApi.oauthUrl');
            if (!apiKey) need.push('livenessApi.clientId and livenessApi.clientSecret');
            if (need.length) problems.push(`${label} is missing ${need.join(', ')}. You can still use it with your own session ID.`);
            else livenessApi = { url: trimSlash(a.url.trim()), oauthUrl: a.oauthUrl.trim(), apiKey };
        }

        // How the Engine API refers to this LV3 environment. Only used for Engine API results.
        const engineApiName = isSet(e.engineApiName) ? e.engineApiName.trim() : isSet(a.engineApiName) ? a.engineApiName.trim() : null;

        const s = e.session || {};
        out.push({
            id: e.id.trim(),
            name: e.name.trim(),
            engineUrl: e.engineUrl.trim(),
            livenessApi,
            engineApiName,
            session: isSet(s.sessionId) ? { sessionId: s.sessionId.trim(), txId: isSet(s.txId) ? s.txId.trim() : '' } : null,
        });
    });
    return out;
}

// ---------- Engine API (EAPI), optional ----------
function loadEngineApi(list, problems) {
    const out = [];
    list.forEach((e, i) => {
        if (!e) return;
        // An entry with no credentials at all (like the untouched template) is skipped quietly: EAPI is optional.
        if (![e.clientId, e.clientSecret].some(isSet)) return;
        const label = `Engine API environment "${e.name || i + 1}"`;
        const need = ['id', 'name', 'url', 'clientId', 'clientSecret'].filter((k) => !isSet(e[k]));
        if (need.length) return problems.push(`${label} is missing ${need.join(', ')}.`);
        if (out.some((o) => o.id === e.id.trim())) return problems.push(`${label}: the id "${e.id}" is used twice.`);
        out.push({ id: e.id.trim(), name: e.name.trim(), url: trimSlash(e.url.trim()), clientId: e.clientId.trim(), clientSecret: e.clientSecret.trim() });
    });
    return out;
}

function load() {
    const { raw, problems } = readRaw();
    const lv3List = raw.livenessV3 || raw.liveness;
    const livenessV3 = loadLivenessV3(Array.isArray(lv3List) ? lv3List : [], problems);
    const engineApi = loadEngineApi(Array.isArray(raw.engineApi) ? raw.engineApi : [], problems);
    return { livenessV3, engineApi, problems };
}

function publicConfig(lanUrls) {
    const c = load();
    return {
        livenessV3: c.livenessV3.map((e) => ({
            id: e.id,
            name: e.name,
            engineUrl: e.engineUrl,
            canCreateSessions: !!e.livenessApi,
            canUseEngineApi: !!(e.livenessApi && e.engineApiName),
            savedSession: e.session,
        })),
        engineApi: c.engineApi.map((e) => ({ id: e.id, name: e.name, host: new URL(e.url).host })),
        problems: c.problems,
        lanUrls,
    };
}

function find(kind, id) {
    const item = load()[kind].find((e) => e.id === id);
    if (!item) throw Object.assign(new Error(`No ${kind === 'livenessV3' ? 'Liveness V3' : 'Engine API'} environment with id "${id}" in environments.json.`), { code: 400 });
    return item;
}

module.exports = { ensureConfigFile, load, publicConfig, find, CONFIG_FILE };
