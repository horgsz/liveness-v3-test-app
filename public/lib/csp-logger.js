// Logs CSP violations to the console. Loaded before the SDK so nothing is missed.
(function () {
    const csp = new URLSearchParams(location.search).get('csp') || 'wasm';
    let count = 0;
    window.cspViolations = [];

    document.addEventListener('securitypolicyviolation', (e) => {
        count += 1;
        const blocked = e.blockedURI || '(inline)';
        const kind =
            blocked === 'eval' ? 'eval() / new Function()' :
            blocked === 'wasm-eval' ? 'WebAssembly compile' :
            blocked === 'inline' ? 'inline script/style' : blocked;
        console.groupCollapsed(
            `%c CSP VIOLATION #${count} %c ${e.effectiveDirective} blocked ${kind} (mode: ${csp})`,
            'background:#c0392b;color:#fff;font-weight:bold;border-radius:3px',
            'color:#c0392b;font-weight:bold'
        );
        console.error('Directive:  ', e.violatedDirective);
        console.error('Blocked:    ', blocked);
        console.error('Source:     ', `${e.sourceFile || '-'}:${e.lineNumber}:${e.columnNumber}`);
        if (e.sample) console.error('Sample:     ', e.sample);
        console.error('Disposition:', e.disposition);
        console.error('Policy:     ', e.originalPolicy);
        console.groupEnd();

        // Let the demo UI react: eval/WASM blocks are what break the SDK's device-behaviour step.
        if (e.effectiveDirective.startsWith('script-src') && (blocked === 'eval' || blocked === 'wasm-eval')) {
            const detail = { mode: csp, directive: e.effectiveDirective, blocked, kind, source: e.sourceFile, policy: e.originalPolicy };
            window.cspViolations.push(detail);
            window.dispatchEvent(new CustomEvent('csp-blocked', { detail }));
        }
    });

    // eval/wasm blocks often surface as thrown errors too; tag them so they're easy to spot.
    const isCspError = (err) =>
        err && (err instanceof EvalError ||
            (typeof WebAssembly !== 'undefined' && err instanceof WebAssembly.CompileError) ||
            /content security policy|unsafe-eval|wasm-unsafe-eval|wasm-eval/i.test(String(err.message || err)));
    const report = (err, where) => {
        if (isCspError(err)) console.error(`%c CSP ERROR %c ${where}`, 'background:#c0392b;color:#fff;font-weight:bold;border-radius:3px', 'color:#c0392b', err);
    };
    window.addEventListener('error', (e) => report(e.error || e.message, 'uncaught error'));
    window.addEventListener('unhandledrejection', (e) => report(e.reason, 'unhandled promise rejection'));

    // WebKit (Safari, iOS, WKWebView) blocks WASM under CSP but never fires securitypolicyviolation,
    // and the SDK swallows the rejection. Wrap the WebAssembly entry points so the block is still seen.
    const isCspMessage = (err) => /unsafe-eval|wasm-unsafe-eval|content security policy/i.test(String((err && err.message) || err));
    const flagWasm = (err, fn) => {
        if (!isCspMessage(err)) return;
        report(err, `WebAssembly.${fn}`);
        const detail = { mode: csp, directive: 'script-src', blocked: 'wasm-eval', kind: 'WebAssembly compile', source: `WebAssembly.${fn}`, policy: String(err.message || err).trim() };
        window.cspViolations.push(detail);
        window.dispatchEvent(new CustomEvent('csp-blocked', { detail }));
    };
    if (typeof WebAssembly !== 'undefined') {
        for (const fn of ['compile', 'compileStreaming', 'instantiate', 'instantiateStreaming']) {
            const orig = WebAssembly[fn];
            if (typeof orig !== 'function') continue;
            WebAssembly[fn] = function (...args) {
                let p;
                try {
                    p = orig.apply(this, args);
                } catch (err) {
                    flagWasm(err, fn);
                    throw err;
                }
                return Promise.resolve(p).catch((err) => {
                    flagWasm(err, fn);
                    throw err;
                });
            };
        }
        WebAssembly.Module = new Proxy(WebAssembly.Module, {
            construct(target, args, newTarget) {
                try {
                    return Reflect.construct(target, args, newTarget);
                } catch (err) {
                    flagWasm(err, 'Module');
                    throw err;
                }
            },
        });
    }

    console.info(`[csp-logger] watching for CSP violations (mode: ${csp})`);
})();
