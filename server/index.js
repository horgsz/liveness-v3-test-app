// Liveness V3 test app server.
//   npm start            http://localhost:8080, this computer only
//   npm run host         also https://<lan-ip>:8443, so phones and other devices on the network can open it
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
const HOST_MODE = process.argv.includes('--host');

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
const { livenessV3, engineApi, problems } = config.load();
console.log(`Liveness V3 environments: ${livenessV3.length}`);
console.log(`Engine API environments: ${engineApi.length}${engineApi.length ? '' : ' (optional, only needed for Engine API results)'}`);
for (const p of problems) console.log(`  ! ${p}`);

let httpsReady = false;
http.createServer(handler).listen(PORT, HOST_MODE ? undefined : '127.0.0.1', () => {
    console.log(`\nOn this computer: http://localhost:${PORT}`);
    if (!HOST_MODE) console.log('To open the app on another device on your network, stop this and run npm run host.');
});

if (HOST_MODE) {
    const tls = loadCert();
    if (!tls) {
        console.log('Other devices need HTTPS for the camera, but openssl was not found to create a certificate.');
    } else {
        https.createServer(tls, handler).listen(HTTPS_PORT, '0.0.0.0', () => {
            httpsReady = true;
            const urls = lanAddresses().map((a) => `https://${a}:${HTTPS_PORT}`);
            if (!urls.length) return console.log('\nNo network connection found. Connect this computer to Wi-Fi, then run npm run host again.');
            console.log(`On another device: ${urls[0]}`);
            for (const u of urls.slice(1)) console.log(`                   ${u} (if the first doesn't load)`);
            console.log('\n  1. Connect the device to the same Wi-Fi as this computer.');
            console.log('  2. Open the address above.');
            console.log('  3. Accept the certificate warning, then allow the camera.');
            console.log('\nAnyone on this network can open the app while it runs. Press Ctrl+C to stop.');
        });
    }
}
