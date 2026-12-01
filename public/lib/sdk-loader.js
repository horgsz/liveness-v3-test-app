// Loads the SDK build chosen by ?sdk= (an external file, so the page's CSP script-src 'self' allows it).
(function () {
    window.SDK_BUILDS = {
        dbe: { file: 'sdk/liveness.js', label: 'Web SDK 3.3.1 (main e10c182)' },
        nodbe: { file: 'sdk/liveness-no-dbe.js', label: 'Web SDK 3.3.1 (main e10c182) without the device behaviour check' },
    };
    // Opening the bare URL restores the last settings, before the SDK bundle is downloaded.
    const saved = localStorage.getItem('lv3-test-app-settings');
    if (!location.search && saved) {
        window.REDIRECTING = true;
        location.replace('?' + saved);
        return;
    }
    const key = new URLSearchParams(location.search).get('sdk');
    window.SDK_KEY = window.SDK_BUILDS[key] ? key : 'dbe';
    // document.write keeps the bundle synchronous so app.js can use Liveness straight away.
    document.write(`<script src="${window.SDK_BUILDS[window.SDK_KEY].file}"><\/script>`);
})();
