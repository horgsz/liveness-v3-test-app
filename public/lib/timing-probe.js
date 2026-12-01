// Timing probe: records when each phase of a run happens, without touching the SDK bundle.
// Hooks WebSocket (socket.io frames), getUserMedia and resource timing, so it must load before the SDK.
// app.js calls timingReset() when a check starts and appends timingSummary() to the session-ready log.
(function () {
    let t0 = 0;
    let marks = [];
    const pendingAcks = new Map();
    const now = () => Math.round(performance.now() - t0);
    const mark = (name) => {
        if (t0 && !marks.some((m) => m.name === name)) marks.push({ name, ms: now() });
    };
    window.timingMark = mark;
    window.timingReset = (start) => {
        t0 = start;
        marks = [];
        pendingAcks.clear();
    };

    // socket.io v4 text frames: 42<ackId?>["event",...] out/in, 43<ackId>[...] ack replies.
    const NativeWS = window.WebSocket;
    window.WebSocket = function (url, protocols) {
        const ws = protocols === undefined ? new NativeWS(url) : new NativeWS(url, protocols);
        mark('ws-connecting');
        ws.addEventListener('open', () => mark('ws-open'));
        ws.addEventListener('message', (e) => {
            if (typeof e.data !== 'string') return;
            if (e.data.startsWith('40')) mark('socketio-connected');
            let m = e.data.match(/^4[25](?:\d+-)?\d*\["([^"]+)"/);
            if (m) mark(`in:${m[1]}`);
            m = e.data.match(/^4[36](?:\d+-)?(\d+)/);
            if (m && pendingAcks.has(m[1])) mark(`ack:${pendingAcks.get(m[1])}`);
        });
        const send = ws.send.bind(ws);
        ws.send = (data) => {
            if (typeof data === 'string') {
                // 42 = event, 45<n>- = event with binary attachments (e.g. dbx:result).
                const m = data.match(/^4[25](?:\d+-)?(\d*)\["([^"]+)"/);
                if (m) {
                    mark(`out:${m[2]}`);
                    if (m[1]) pendingAcks.set(m[1], m[2]);
                }
            }
            return send(data);
        };
        return ws;
    };
    Object.assign(window.WebSocket, NativeWS);
    window.WebSocket.prototype = NativeWS.prototype;

    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = (c) => {
            mark('getUserMedia-start');
            return gum(c).then((s) => {
                mark('getUserMedia-done');
                return s;
            });
        };
    }
    document.addEventListener('DOMContentLoaded', () => {
        const v = document.getElementById('videoInput');
        if (v) v.addEventListener('playing', () => mark('camera-visible'));
    });

    // Downloads of the device-behaviour module (cross-origin JS/WASM fetched via dbx:init).
    const downloads = [];
    if (window.PerformanceObserver) {
        new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
                if (!t0 || e.startTime < t0 || new URL(e.name).origin === location.origin) continue;
                const u = new URL(e.name);
                const file = `${u.host}${u.pathname}`;
                downloads.push(`${file} ${Math.round(e.startTime - t0)}+${Math.round(e.duration)}ms`);
            }
        }).observe({ type: 'resource', buffered: true });
    }

    window.timingSummary = () => {
        const parts = marks.map((m) => `${m.name}@${m.ms}`);
        const dl = downloads.splice(0);
        if (dl.length) parts.push(`downloads[${dl.join('; ')}]`);
        return parts.join(' ');
    };
})();
