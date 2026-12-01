// Liveness V3 test app server.
//   npm start            http://localhost:8080 and https://<lan-ip>:8443 (for phones)
//   PORT=9000 npm start  change the HTTP port (HTTPS uses PORT + 363 unless HTTPS_PORT is set)
// Serves public/ only. The page's Content-Security-Policy header is chosen by ?csp= so the SDK can be tested under each policy.
const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const api = require('./api');
const config = require('./config');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const CERT_DIR = path.join(ROOT, 'certs');
const PORT = Number(process.env.PORT || 8080);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || PORT + 363);

// Everything except script-src stays permissive so eval/WebAssembly handling is the only variable.
const BASE = [
    "default-src 'self' https: wss: data: blob:",
    "style-src 'self' 'unsafe-inline' https:",
    'img-src * data: blob:',
    'media-src * data: blob:',
    'connect-src * wss: data: blob:',
    'worker-src * blob:',
];
const SCRIPT_SRC = "script-src 'self' https: blob:";
const POLICIES = {
    wasm: [...BASE, `${SCRIPT_SRC} 'wasm-unsafe-eval'`].join('; '),
    unsafe: [...BASE, `${SCRIPT_SRC} 'unsafe-eval'`].join('; '),
    none: [...BASE, SCRIPT_SRC].join('; '),
    off: null,
};

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.wasm': 'application/wasm',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
};

const lanAddresses = () =>
    Object.values(os.networkInterfaces())
        .flat()
        .filter((i) => i && i.family === 'IPv4' && !i.internal)
        .map((i) => i.address);

function handler(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const ctx = {
        ip: (req.socket.remoteAddress || '').replace(/^::ffff:/, ''),
        protocol: req.socket.encrypted ? 'https' : 'http',
        lanUrls: httpsReady ? lanAddresses().map((a) => `https://${a}:${HTTPS_PORT}`) : [],
    };
    if (api.handle(req, res, url.pathname, ctx)) return;

    let file;
    try {
        file = path.join(PUBLIC, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    } catch (_) {
        return res.writeHead(400).end();
    }
    if (!file.startsWith(PUBLIC + path.sep) || path.basename(file).startsWith('.')) return res.writeHead(403).end();
    fs.readFile(file, (err, body) => {
        if (err) return res.writeHead(404).end('Not found');
        const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' };
        if (file.endsWith('.html')) {
            const mode = url.searchParams.get('csp') || 'wasm';
            const policy = mode in POLICIES ? POLICIES[mode] : POLICIES.wasm;
            if (policy) headers['Content-Security-Policy'] = policy;
        }
        res.writeHead(200, headers).end(body);
    });
}

// A self-signed certificate so phones on the same network get a secure context for the camera.
function loadCert() {
    const cert = path.join(CERT_DIR, 'cert.pem');
    const key = path.join(CERT_DIR, 'key.pem');
    if (!fs.existsSync(cert) || !fs.existsSync(key)) {
        try {
            fs.mkdirSync(CERT_DIR, { recursive: true });
            execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '825', '-subj', '/CN=liveness-test-app', '-keyout', key, '-out', cert], { stdio: 'ignore' });
            console.log('Created a self-signed certificate in certs/.');
        } catch (_) {
            return null;
        }
    }
    return { cert: fs.readFileSync(cert), key: fs.readFileSync(key) };
}

if (config.ensureConfigFile()) console.log('Created environments.json from environments.example.json. Add your credentials to it.');
const { liveness, engineApi, problems } = config.load();
console.log(`Environments: ${liveness.length} liveness, ${engineApi.length} Engine API.`);
for (const p of problems) console.log(`  ! ${p}`);

let httpsReady = false;
http.createServer(handler).listen(PORT, () => console.log(`\nOpen http://localhost:${PORT}`));

const tls = loadCert();
if (tls) {
    https.createServer(tls, handler).listen(HTTPS_PORT, '0.0.0.0', () => {
        httpsReady = true;
        for (const a of lanAddresses()) console.log(`On a phone (same network): https://${a}:${HTTPS_PORT}`);
    });
} else {
    console.log('HTTPS is off: openssl was not found to create a certificate. Phone testing needs HTTPS.');
}
