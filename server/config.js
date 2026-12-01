// Loads environments.json. Read on every request, so edits apply without restarting the server.
// Secrets stay on the server: publicConfig() is the only view sent to the browser.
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

const isSet = (v) => typeof v === 'string' && v.trim() !== '' && !/^<.*>$/.test(v.trim());
const trimSlash = (u) => u.replace(/\/+$/, '');

function readRaw() {
    if (!fs.existsSync(CONFIG_FILE)) return { raw: { liveness: [], engineApi: [] }, problems: ['environments.json is missing. Copy environments.example.json to environments.json.'] };
    try {
        return { raw: JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')), problems: [] };
    } catch (err) {
        return { raw: { liveness: [], engineApi: [] }, problems: [`environments.json is not valid JSON: ${err.message}`] };
    }
}

function load() {
    const { raw, problems } = readRaw();
    const liveness = [];
    const engineApi = [];
    const seen = new Set();

    (Array.isArray(raw.liveness) ? raw.liveness : []).forEach((e, i) => {
        const label = `Liveness environment "${(e && e.name) || i + 1}"`;
        if (!e || !isSet(e.id) || !isSet(e.name) || !isSet(e.engineUrl)) {
            problems.push(`${label} needs an id, name and engineUrl.`);
            return;
        }
        if (seen.has(`lv:${e.id}`)) return problems.push(`${label}: the id "${e.id}" is used twice.`);
        seen.add(`lv:${e.id}`);

        let api = null;
        if (e.api && Object.values(e.api).some(isSet)) {
            const a = e.api;
            const apiKey = isSet(a.apiKey) ? a.apiKey.trim() : isSet(a.clientId) && isSet(a.clientSecret) ? Buffer.from(`${a.clientId.trim()}:${a.clientSecret.trim()}`).toString('base64') : null;
            const need = [];
            if (!isSet(a.url)) need.push('api.url');
            if (!isSet(a.oauthUrl)) need.push('api.oauthUrl');
            if (!apiKey) need.push('api.clientId and api.clientSecret');
            if (need.length) problems.push(`${label} is missing ${need.join(', ')}. You can still use it with your own session ID.`);
            else api = { url: trimSlash(a.url.trim()), oauthUrl: a.oauthUrl.trim(), apiKey, engineApiName: isSet(a.engineApiName) ? a.engineApiName.trim() : null };
        }
        const s = e.session || {};
        liveness.push({
            id: e.id.trim(),
            name: e.name.trim(),
            engineUrl: e.engineUrl.trim(),
            api,
            session: isSet(s.sessionId) ? { sessionId: s.sessionId.trim(), txId: isSet(s.txId) ? s.txId.trim() : '' } : null,
        });
    });

    (Array.isArray(raw.engineApi) ? raw.engineApi : []).forEach((e, i) => {
        const label = `Engine API environment "${(e && e.name) || i + 1}"`;
        const need = ['id', 'name', 'url', 'clientId', 'clientSecret'].filter((k) => !e || !isSet(e[k]));
        if (need.length) return problems.push(`${label} is missing ${need.join(', ')}.`);
        if (seen.has(`ea:${e.id}`)) return problems.push(`${label}: the id "${e.id}" is used twice.`);
        seen.add(`ea:${e.id}`);
        engineApi.push({ id: e.id.trim(), name: e.name.trim(), url: trimSlash(e.url.trim()), clientId: e.clientId.trim(), clientSecret: e.clientSecret.trim() });
    });

    return { liveness, engineApi, problems };
}

function publicConfig(lanUrls) {
    const c = load();
    return {
        liveness: c.liveness.map((e) => ({
            id: e.id,
            name: e.name,
            engineUrl: e.engineUrl,
            canCreateSessions: !!e.api,
            canUseEngineApi: !!(e.api && e.api.engineApiName),
            savedSession: e.session,
        })),
        engineApi: c.engineApi.map((e) => ({ id: e.id, name: e.name, host: new URL(e.url).host })),
        problems: c.problems,
        lanUrls,
    };
}

function find(kind, id) {
    const list = load()[kind];
    const item = list.find((e) => e.id === id);
    if (!item) throw Object.assign(new Error(`No ${kind === 'liveness' ? 'liveness' : 'Engine API'} environment with id "${id}" in environments.json.`), { code: 400 });
    return item;
}

module.exports = { ensureConfigFile, load, publicConfig, find, CONFIG_FILE };
