/* Liveness V3 test app. Settings live in the URL (and localStorage), so a link reproduces a setup. */
const $ = (sel) => document.querySelector(sel);
const params = new URLSearchParams(location.search);
const STORE_KEY = 'lv3-test-app-settings';
const PREVIEW = params.get('preview');

const STEPS = [
    { action: 'face', name: 'face', text: 'Fit your face inside the oval', done: 'Face found' },
    { action: 'smile', name: 'smile', text: 'Smile', done: 'Smile found' },
];
const STEP_TIMEOUT_MS = 8000;
// The SDK's auth needs a tx_id, but the engine doesn't match it to the session, so pasted sessions all use this fixed one.
// Sessions the app creates use the tx_id they were created with.
const PASTED_SESSION_TX_ID = '0a5cdb53-c9ca-4f39-b8b0-e9d4414273fa';
const PAUSE_BETWEEN_STEPS_MS = 3000;

const CSP_LABELS = { wasm: 'Allow WebAssembly', unsafe: 'Allow all eval', none: 'Block WebAssembly', off: 'No policy' };
const FLAG_LABELS = { omit: 'Left out', false: 'false', true: 'true' };

let CONFIG = { livenessV3: [], engineApi: [], problems: [], lanUrls: [] };
let run = null;

/* ---------- device ---------- */
function detectDevice() {
    const ua = navigator.userAgent;
    const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1; // iPadOS reports a Mac UA
    let device, os;
    if (/iPhone/.test(ua)) [device, os] = ['iPhone', 'iOS'];
    else if (/iPad/.test(ua) || touchMac) [device, os] = ['iPad', 'iPadOS'];
    else if (/Android/.test(ua)) [device, os] = [/Mobile/.test(ua) ? 'Android phone' : 'Android tablet', 'Android'];
    else if (/Macintosh/.test(ua)) [device, os] = ['Mac', 'macOS'];
    else if (/Windows/.test(ua)) [device, os] = ['Windows PC', 'Windows'];
    else if (/Linux/.test(ua)) [device, os] = ['Linux PC', 'Linux'];
    else [device, os] = ['Unknown', 'Unknown'];
    const osVer = (ua.match(/(?:iPhone OS|CPU OS|Android) ([\d_.]+)/) || [])[1];
    if (osVer) os += ' ' + osVer.replace(/_/g, '.');
    const browser =
        /EdgA?\//.test(ua) ? 'Edge' :
        /SamsungBrowser\//.test(ua) ? 'Samsung Internet' :
        /CriOS\//.test(ua) ? 'Chrome (iOS)' :
        /FxiOS\//.test(ua) ? 'Firefox (iOS)' :
        /Firefox\//.test(ua) ? 'Firefox' :
        /Chrome\//.test(ua) ? 'Chrome' :
        /Version\/[\d.]+.*Safari\//.test(ua) ? 'Safari' :
        /AppleWebKit/.test(ua) ? 'WebKit view' : 'Unknown';
    const engine = /Firefox\//.test(ua) && !/FxiOS/.test(ua) ? 'Gecko' : /Chrome\//.test(ua) && !/iPhone|iPad/.test(ua) ? 'Blink' : 'WebKit';
    return { device, os, browser, engine, label: `${device}, ${os}, ${browser}` };
}
const DEVICE = detectDevice();

/* ---------- settings ---------- */
const radio = (name) => document.querySelector(`input[name="${name}"]:checked`);
const envById = (id) => CONFIG.livenessV3.find((e) => e.id === id);
const eapiById = (id) => CONFIG.engineApi.find((e) => e.id === id);

function settings() {
    return {
        env: $('#env').value,
        session: (radio('session') || {}).value || 'new',
        result: (radio('result') || {}).value || 'browser',
        eapi: $('#eapi').value,
        flag: (radio('flag') || {}).value || 'omit',
        sdk: SDK_KEY,
        csp: params.get('csp') || 'wasm',
    };
}

function saveSettings() {
    if (PREVIEW) return;
    const s = settings();
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(s)) if (v) next.set(k, v);
    history.replaceState(null, '', '?' + next);
    localStorage.setItem(STORE_KEY, next.toString());
}

function setRadio(name, value) {
    const input = document.querySelector(`input[name="${name}"][value="${value}"]`);
    if (input) input.checked = true;
}

function setEnabled(name, value, enabled) {
    const input = document.querySelector(`input[name="${name}"][value="${value}"]`);
    input.disabled = !enabled;
    input.closest('.option').classList.toggle('disabled', !enabled);
    if (!enabled && input.checked) {
        const other = [...document.querySelectorAll(`input[name="${name}"]`)].find((i) => !i.disabled);
        if (other) other.checked = true;
    }
}

function renderForm() {
    const env = envById($('#env').value);
    if (!env) return;
    $('#env-hint').textContent = `Engine: ${env.engineUrl.replace(/^wss:\/\//, '')}`;
    const eapiEnv = eapiById($('#eapi').value);
    $('#eapi-hint').textContent = eapiEnv ? `API: ${eapiEnv.host}` : '';

    const eapiPossible = env.canUseEngineApi && CONFIG.engineApi.length > 0;
    setEnabled('result', 'engine-api', eapiPossible);
    $('#result-eapi-hint').textContent = eapiPossible
        ? 'Uploads the session to the Engine API and shows its overall result, which includes the device behaviour check.'
        : !CONFIG.engineApi.length
            ? 'Optional. To use this, add an Engine API environment to environments.json.'
            : `Optional. To use this, add livenessApi credentials and engineApiName for ${env.name} to environments.json.`;
    const useEapi = radio('result').value === 'engine-api';

    setEnabled('session', 'new', env.canCreateSessions);
    setEnabled('session', 'own', !useEapi);
    if (useEapi) setRadio('session', 'new');
    $('#session-new-hint').textContent = !env.canCreateSessions
        ? `To use this, add livenessApi credentials for ${env.name} to environments.json.`
        : useEapi
            ? 'The Engine API needs a new session for every check.'
            : 'The app creates a fresh session for every check.';

    $('#own-session').hidden = radio('session').value !== 'own';
    $('#eapi-options').hidden = !useEapi;
    saveSettings();
}

function setupForm() {
    const envSelect = $('#env');
    envSelect.innerHTML = '';
    for (const e of CONFIG.livenessV3) envSelect.add(new Option(e.name, e.id));
    const eapiSelect = $('#eapi');
    eapiSelect.innerHTML = '';
    for (const e of CONFIG.engineApi) eapiSelect.add(new Option(e.name, e.id));

    if (envById(params.get('env'))) envSelect.value = params.get('env');
    if (eapiById(params.get('eapi'))) eapiSelect.value = params.get('eapi');
    setRadio('session', params.get('session') === 'own' ? 'own' : 'new');
    setRadio('result', params.get('result') === 'engine-api' ? 'engine-api' : 'browser');
    setRadio('flag', ['omit', 'true', 'false'].includes(params.get('flag')) ? params.get('flag') : 'omit');
    setRadio('sdk', SDK_KEY);
    setRadio('csp', CSP_LABELS[params.get('csp')] ? params.get('csp') : 'wasm');
    $('#advanced').open = SDK_KEY !== 'dbe' || (params.get('csp') || 'wasm') !== 'wasm';

    // A session belongs to one environment, so clear a pasted one when the environment changes.
    envSelect.addEventListener('change', () => {
        $('#sid').value = '';
        renderForm();
    });
    $('#form').addEventListener('change', (e) => {
        // The SDK build and the CSP header are chosen when the page loads, so these need a reload.
        if (e.target.name === 'sdk' || e.target.name === 'csp') {
            const next = new URLSearchParams(location.search);
            next.set(e.target.name, e.target.value);
            localStorage.setItem(STORE_KEY, next.toString());
            location.search = next.toString();
            return;
        }
        if (e.target.id !== 'env') renderForm();
    });
    $('#form').addEventListener('submit', (e) => {
        e.preventDefault();
        start();
    });
    renderForm();
}

function renderProblems() {
    const box = $('#problems');
    if (!CONFIG.livenessV3.length) CONFIG.problems.unshift('There are no Liveness V3 environments. Add one to the livenessV3 list in environments.json, then reload this page.');
    box.hidden = !CONFIG.problems.length;
    box.querySelector('ul').innerHTML = '';
    for (const p of CONFIG.problems) box.querySelector('ul').appendChild(Object.assign(document.createElement('li'), { textContent: p }));
    $('#start').disabled = !CONFIG.livenessV3.length;
}

function renderFooter() {
    $('#about').textContent = `${SDK_BUILDS[SDK_KEY].label}. This device: ${DEVICE.label}. Each run is saved to results/test-results.csv.`;
    const phone = CONFIG.lanUrls && CONFIG.lanUrls[0];
    if (phone && location.hostname === 'localhost') {
        $('#phone').hidden = false;
        $('#phone').textContent = `To test on a phone or another device on the same network, open ${phone} and accept the certificate warning.`;
    }
}

/* ---------- views ---------- */
function show(view) {
    for (const id of ['setup', 'capture', 'result']) $('#' + id).hidden = id !== view;
    window.scrollTo(0, 0);
}

function setInstruction(text, stepIndex) {
    $('#instruction').textContent = text;
    $('#step-count').textContent = stepIndex == null ? '' : `Step ${stepIndex + 1} of ${STEPS.length}`;
}

/* ---------- logging (server appends to results/test-results.csv) ---------- */
function logRun(event, result, detail = '') {
    if (PREVIEW || !run) return;
    const record = {
        event,
        result,
        ms: Math.round(performance.now() - run.startedAt),
        env: run.s.env,
        csp: run.s.csp,
        device_behaviour: SDK_KEY === 'nodbe' ? 'off' : 'on',
        device: DEVICE.device,
        os: DEVICE.os,
        browser: DEVICE.browser,
        engine: DEVICE.engine,
        session_id: run.auth ? run.auth.session_id : '',
        detail,
        ua: navigator.userAgent,
        sdk_version: SDK_BUILDS[SDK_KEY].version,
    };
    console.info('[test-log]', record);
    fetch('/api/log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(record), keepalive: true }).catch(() => {});
}

async function post(url, body) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
    return json;
}

/* ---------- run a check ---------- */
let sessionStartedAt = -1; // index into window.cspViolations when this run began
const sessionCspViolation = () => (sessionStartedAt >= 0 && window.cspViolations ? window.cspViolations[sessionStartedAt] : undefined);
window.addEventListener('csp-blocked', (e) => {
    if (sessionStartedAt >= 0) showCspError(e.detail);
});

async function start() {
    const s = settings();
    const env = envById(s.env);
    $('#form-error').hidden = true;
    if (s.session === 'own' && !$('#sid').value.trim()) {
        $('#form-error').textContent = 'Enter a session ID, or choose Create a new session.';
        $('#form-error').hidden = false;
        return;
    }

    run = { s, env, startedAt: performance.now(), auth: null, eapi: null, logged: false, step: 0, finished: false };
    sessionStartedAt = window.cspViolations ? window.cspViolations.length : 0;
    window.timingReset(run.startedAt);
    show('capture');
    $('#oval').classList.remove('ok');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        return showCameraError({ name: 'NoMediaDevices', message: 'navigator.mediaDevices is undefined' });
    }

    try {
        if (s.result === 'engine-api') {
            setInstruction('Creating Engine API and Liveness sessions…');
            window.timingMark('eapi-session-start');
            run.eapi = await post('/api/engine-api/session', { liveness_env: env.id, engine_api_env: s.eapi });
            window.timingMark('eapi-session-done');
            run.auth = { session_id: run.eapi.lv3_session_id, tx_id: run.eapi.tx_id };
        } else if (s.session === 'new') {
            setInstruction('Creating a session…');
            run.auth = await post('/api/session', { liveness_env: env.id });
        } else {
            run.auth = { session_id: $('#sid').value.trim(), tx_id: PASTED_SESSION_TX_ID };
        }
    } catch (err) {
        logRun('error', 'Error', `create session: ${err.message}`);
        return showResult({
            state: 'fail',
            title: 'Couldn’t create a session',
            text: err.message,
            fixes: ['Check livenessApi for this environment, and the engineApi entry if you chose Engine API, in environments.json.', 'Reload this page after editing environments.json.'],
        });
    }

    setInstruction(`Connecting to ${env.name}…`);
    Liveness.createSession(env.engineUrl, { videoElement: $('#videoInput'), auth: run.auth })
        .then((sessionId) => {
            if (cspRefused) return;
            console.log('Session created', sessionId);
            run.logged = true;
            logRun('session-ready', 'Success', `device check passed, session created | ${window.timingSummary()}`);
            processStep();

            Liveness.observer.on('error', (err) => {
                console.error(err);
                if (sessionCspViolation()) return showCspError(sessionCspViolation());
                if (run.finished) return;
                logRun('error', 'Error', `session error: ${(err && err.message) || err}`);
                stopSession();
                showResult({ state: 'fail', title: 'The session stopped', text: (err && err.message) || 'The liveness engine reported an error.', tech: JSON.stringify(err, null, 2) });
            });
        })
        .catch((err) => {
            console.error(err);
            if (sessionCspViolation()) return showCspError(sessionCspViolation());
            if (CAMERA_ERRORS[err && err.name]) return showCameraError(err);
            const message = (err && (err.message || err.name)) || String(err);
            if (!run.logged) logRun('error', 'Error', message);
            const auth = /E01|auth/i.test(message);
            showResult({
                state: 'fail',
                title: auth ? 'The liveness engine rejected the session' : 'Couldn’t connect to the liveness engine',
                text: auth ? 'The session ID was not accepted.' : message,
                fixes: auth
                    ? ['Use a session ID that hasn’t been used yet, or choose Create a new session.', 'Check that the session belongs to the environment you chose.']
                    : ['Check engineUrl for this environment in environments.json.', 'Check your network connection or VPN.'],
                tech: message,
            });
        });
}

function processStep() {
    const step = STEPS[run.step];
    setInstruction(step.text, run.step);
    $('#oval').classList.remove('ok');

    Liveness.detect(step.action, {
        retry: true,
        timeout: STEP_TIMEOUT_MS,
        onRepeat: () => setInstruction(`Try again. ${step.text}`, run.step),
    })
        .then(() => {
            if (run.finished) return;
            $('#oval').classList.add('ok');
            setInstruction(step.done, run.step);
            setTimeout(() => {
                if (run.finished) return;
                if (run.step === STEPS.length - 1) return complete(true);
                run.step += 1;
                processStep();
            }, PAUSE_BETWEEN_STEPS_MS);
        })
        .catch(() => {
            if (cspRefused || run.finished) return;
            complete(false, step);
        });
}

function stopSession() {
    run.finished = true;
    try {
        return Promise.resolve(Liveness.close()).catch((e) => console.warn('close failed', e));
    } catch (e) {
        return Promise.resolve();
    }
}

function complete(passed, failedStep) {
    logRun('liveness-verdict', passed ? 'Pass' : 'Fail');
    setInstruction('Finishing…');
    stopSession().then(() => {
        const eapiNote = run.eapi ? ' The Engine API result is below.' : '';
        showResult(
            passed
                ? { state: 'pass', checked: true, title: 'Passed', text: `The face and smile steps passed in the browser.${eapiNote}` }
                : { state: 'fail', checked: true, title: 'Failed', text: `The ${failedStep.name} step wasn’t detected within ${STEP_TIMEOUT_MS / 1000} seconds, after two tries.${eapiNote}` }
        );
        if (run.eapi) runEngineApi();
    });
}

/* ---------- result ---------- */
// `checked` is true when the face and smile steps ran to a pass or fail (not a setup error).
function showResult({ state, title, text, fixes, tech, checked = false }) {
    show('result');
    $('#result').className = `page ${state}${checked ? '' : ' problem'}`;
    $('#verdict').textContent = title;
    $('#verdict-text').textContent = text;
    $('#fix').hidden = !(fixes && fixes.length);
    $('#fix ol').innerHTML = '';
    for (const f of fixes || []) $('#fix ol').appendChild(Object.assign(document.createElement('li'), { textContent: f }));
    $('#fix details').hidden = !tech;
    $('#fix pre').textContent = tech || '';
    $('#eapi-result').hidden = !(checked && run.eapi);
    $('#authority-note').hidden = !(checked && !run.eapi);
    renderDetails();
}

function renderDetails() {
    const dl = $('#details');
    dl.innerHTML = '';
    const rows = [['Liveness environment', run.env.name]];
    if (run.auth) rows.push(['Session ID', run.auth.session_id, true]);
    if (run.auth && run.s.session !== 'own') rows.push(['Transaction ID', run.auth.tx_id, true]);
    if (run.eapi) rows.push(['Engine API environment', (eapiById(run.s.eapi) || {}).name || run.s.eapi], ['Engine API session', run.eapi.eapi_session_id, true]);
    rows.push(
        ['Device behaviour check', SDK_KEY === 'nodbe' ? 'Off' : 'On'],
        ['Page security policy', CSP_LABELS[run.s.csp] || run.s.csp],
        ['Time', `${((performance.now() - run.startedAt) / 1000).toFixed(1)} seconds`],
        ['Device', DEVICE.label]
    );
    for (const [label, value, mono] of rows) {
        dl.appendChild(Object.assign(document.createElement('dt'), { textContent: label }));
        dl.appendChild(Object.assign(document.createElement('dd'), { textContent: value, className: mono ? 'mono' : '' }));
    }
}

/* ---------- Engine API ---------- */
const askButtons = () => document.querySelectorAll('.ask-again button');

async function runEngineApi() {
    $('#eapi-upload').textContent = 'Waiting for the session video, then uploading it…';
    askButtons().forEach((b) => (b.disabled = true));
    const body = { ...run.eapi, liveness_env: run.env.id, engine_api_env: run.s.eapi };
    try {
        const up = await post('/api/engine-api/upload', body);
        console.log('[engine-api] upload', up);
        $('#eapi-upload').textContent = up.status === 200 ? `Uploaded (HTTP ${up.status})` : `Upload failed (HTTP ${up.status}) ${up.body.message || ''}`.trim();
        $('#eapi-dbe').textContent = up.device_behaviour === 'flagged' ? 'Flagged' : up.device_behaviour === 'passed' ? 'Passed' : up.device_behaviour;
        $('#eapi-dbe').className = up.device_behaviour === 'flagged' ? 'flagged' : '';
        logRun('eapi-upload', `HTTP ${up.status}`, `eapi_env=${run.s.eapi} eapi=${run.eapi.eapi_session_id} dbe=${up.device_behaviour}`);
        if (up.status !== 200) return;
    } catch (err) {
        $('#eapi-upload').textContent = `Upload failed: ${err.message}`;
        $('#eapi-dbe').textContent = 'Unknown';
        return;
    }
    askButtons().forEach((b) => (b.disabled = false));
    await askEngineApi(run.s.flag);
}

async function askEngineApi(ignore) {
    const row = $('#eapi-rows').insertRow();
    row.innerHTML = '<td></td><td>…</td><td></td>';
    if (ignore === 'omit') row.cells[0].textContent = 'Left out';
    else row.cells[0].appendChild(Object.assign(document.createElement('code'), { textContent: ignore }));
    try {
        const r = await post('/api/engine-api/result', { eapi_session_id: run.eapi.eapi_session_id, engine_api_env: run.s.eapi, ignore });
        console.log('[engine-api] result', r);
        const overall = r.body.liveness_overall_result || '';
        row.cells[1].textContent = r.status;
        const strong = Object.assign(document.createElement('span'), {
            textContent: overall || '—',
            className: /high/i.test(overall) ? 'risk-high' : /low/i.test(overall) ? 'risk-low' : '',
        });
        row.cells[2].replaceChildren(strong, Object.assign(document.createElement('small'), { textContent: r.body.message || r.request }));
        logRun('eapi-result', overall || `HTTP ${r.status}`, `eapi_env=${run.s.eapi} ignore_device_behaviour=${ignore} http=${r.status} eapi=${run.eapi.eapi_session_id} ${r.body.message || ''}`.trim());
    } catch (err) {
        row.cells[1].textContent = 'Error';
        row.cells[2].textContent = err.message;
    }
}
askButtons().forEach((b) => b.addEventListener('click', () => askEngineApi(b.dataset.ignore)));

/* ---------- camera and security policy errors ---------- */
const CAMERA_ERRORS = {
    NotFoundError: {
        title: 'No camera found',
        text: 'The browser couldn’t find a camera that matches what the liveness engine asked for.',
        fixes: ['Connect or turn on a camera.', 'Close Zoom, Teams, FaceTime or other tabs that may be using it.', 'Check System Settings › Privacy & Security › Camera.'],
    },
    NotAllowedError: {
        title: 'Camera access is blocked',
        text: 'This page needs permission to use the camera.',
        fixes: ['Click the camera icon in the address bar and choose Allow.', 'Check System Settings › Privacy & Security › Camera for your browser.', 'Reload the page and try again.'],
    },
    NotReadableError: {
        title: 'The camera is in use',
        text: 'Another app or browser tab is using the camera.',
        fixes: ['Quit video call apps such as Zoom, Teams, Meet or FaceTime.', 'Close other tabs that use the camera.', 'Unplug and reconnect an external camera.'],
    },
    OverconstrainedError: {
        title: 'This camera can’t be used',
        text: 'The camera doesn’t support the settings the liveness engine asked for.',
        fixes: ['Try the built-in camera or a different one.', 'Try another browser.'],
    },
    SecurityError: {
        title: 'The camera needs a secure page',
        text: 'Browsers only allow the camera on https:// pages or on localhost.',
        fixes: ['Open the app at http://localhost:8080, or at the https:// address the server shows.'],
    },
    NoMediaDevices: {
        title: 'The camera isn’t available',
        text: 'This browser, or this page address, doesn’t give access to the camera.',
        fixes: ['Open the app at http://localhost:8080, or at the https:// address the server shows.', 'Use a current version of Chrome, Safari, Edge or Firefox.'],
    },
};

function showCameraError(err) {
    if (!run.logged) {
        run.logged = true;
        logRun('camera-error', 'Camera error', `${err.name}: ${err.message || ''}`);
    }
    stopSession();
    showResult({ state: 'fail', ...CAMERA_ERRORS[err.name], tech: `${err.name}${err.message ? ': ' + err.message : ''}` });
}

let cspRefused = false;
function showCspError(v) {
    if (cspRefused) return;
    cspRefused = true;
    if (!run.logged) {
        run.logged = true;
        logRun('csp-violation', 'CSP violation', `${v.directive} blocked ${v.blocked} via ${v.source || '-'}`);
    }
    showResult({
        state: 'fail',
        title: 'Blocked by the page security policy',
        text: `The policy blocked ${v.kind}, which the SDK needs for the device behaviour check.${v.mode === 'none' ? ' This is expected, because Block WebAssembly is selected under Advanced.' : ''}`,
        fixes:
            v.mode === 'none'
                ? ['To run a normal check, open Advanced and choose Allow WebAssembly.']
                : ["Add 'wasm-unsafe-eval' to the page's script-src directive.", 'Check the Content-Security-Policy response header in DevTools › Network.'],
        tech: `${v.directive} blocked ${v.blocked}\nPolicy mode: ${v.mode}${v.source ? '\nSource: ' + v.source : ''}${v.policy ? '\nPolicy: ' + v.policy : ''}`,
    });
    // The SDK swallows this failure and would otherwise wait for its 45 second fallback.
    stopSession();
}

/* ---------- buttons ---------- */
// Each check gets a fresh page so the SDK singleton starts from a clean state.
$('#again').addEventListener('click', () => {
    if (run && run.s.session !== 'own') sessionStorage.setItem('autostart', '1');
    location.reload();
});
$('#change').addEventListener('click', () => location.reload());
$('#cancel').addEventListener('click', () => {
    logRun('cancelled', 'Cancelled');
    stopSession().then(() => location.reload());
});

/* ---------- preview (design checks without a camera): ?preview=capture|pass|fail|camera|csp|engine-api ---------- */
function runPreview() {
    const env = CONFIG.livenessV3[0] || { id: 'demo', name: 'AU Staging', engineUrl: '' };
    run = {
        s: { ...settings(), result: PREVIEW === 'engine-api' ? 'engine-api' : 'browser' },
        env,
        startedAt: performance.now() - 14200,
        auth: { session_id: '509cc15c-b969-472c-bbb1-bd1f19dc4b5e', tx_id: '0a5cdb53-c9ca-4f39-b8b0-e9d4414273fa' },
        eapi: null,
        logged: true,
        step: 0,
    };
    if (PREVIEW === 'capture') {
        show('capture');
        setInstruction(STEPS[0].text, 0);
    } else if (PREVIEW === 'camera') {
        showCameraError({ name: 'NotAllowedError', message: 'Permission denied' });
    } else if (PREVIEW === 'csp') {
        sessionStartedAt = 0;
        WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).catch(() => {});
    } else if (PREVIEW === 'engine-api') {
        run.eapi = { eapi_session_id: '6f1d2a90-3c4b-4e1a-9a37-0d2f7b8c1e55' };
        showResult({ state: 'pass', checked: true, title: 'Passed', text: 'The face and smile steps passed in the browser. The Engine API result is below.' });
        $('#eapi-upload').textContent = 'Uploaded (HTTP 200)';
        $('#eapi-dbe').textContent = 'Flagged';
        $('#eapi-dbe').className = 'flagged';
        $('#eapi-rows').innerHTML =
            '<tr><td>Left out</td><td>200</td><td><span class="risk-high">High Risk</span><small>POST /v4.3/liveness_result?liveness_id=1</small></td></tr>' +
            '<tr><td><code>true</code></td><td>200</td><td><span class="risk-low">Low Risk</span><small>POST /v4.3/liveness_result?liveness_id=1&amp;ignore_device_behaviour=true</small></td></tr>';
    } else {
        const pass = PREVIEW !== 'fail';
        showResult(pass ? { state: 'pass', checked: true, title: 'Passed', text: 'The face and smile steps passed in the browser.' } : { state: 'fail', checked: true, title: 'Failed', text: 'The smile step wasn’t detected within 8 seconds, after two tries.' });
    }
}

/* ---------- init ---------- */
if (!window.REDIRECTING) {
    renderFooter();
    fetch('/api/config')
        .then((r) => r.json())
        .then((c) => {
            CONFIG = c;
            renderProblems();
            renderFooter();
            if (CONFIG.livenessV3.length) setupForm();
            if (PREVIEW) return runPreview();
            if (sessionStorage.getItem('autostart')) {
                sessionStorage.removeItem('autostart');
                if (CONFIG.livenessV3.length) start();
            }
        })
        .catch(() => {
            CONFIG.problems = ['The app server isn’t responding. Start it with npm start, then reload this page.'];
            renderProblems();
        });
    console.log('SDK:', SDK_BUILDS[SDK_KEY].label, '| CSP:', params.get('csp') || 'wasm', '| Device:', DEVICE.label);
}
