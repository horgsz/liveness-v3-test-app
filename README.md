# Liveness V3 test app

Run a Liveness V3 check in your browser and see the result, either from the Web SDK or from the Engine API.

## Run it

You need [Node.js](https://nodejs.org) 18 or later and a camera. There's nothing to install.

```bash
npm start
```

Open http://localhost:8080.

The first time you run it, the server creates `environments.json` from `environments.example.json`. Add your credentials to that file (see below), then reload the page. You don't need to restart the server after editing it.

## Add environments and credentials

All environments live in `environments.json`. Git ignores this file, and its secrets stay on the server: the browser only sees environment names and URLs.

There are two lists. Add as many entries as you need to either one.

### `liveness`: Liveness V3 environments

```json
{
  "id": "au-staging",
  "name": "AU Staging",
  "engineUrl": "wss://engine.au.staging.v3.liveness.idkit.io",
  "api": {
    "url": "https://api.au.staging.v3.liveness.idkit.io/v1",
    "oauthUrl": "https://<your-cognito-domain>/oauth2/token",
    "clientId": "<client id>",
    "clientSecret": "<client secret>",
    "engineApiName": "staging-au-v3"
  }
}
```

| Field | Required | What it's for |
|---|---|---|
| `id` | Yes | A short unique name, used in links. |
| `name` | Yes | What the app shows. |
| `engineUrl` | Yes | The `wss://` engine the SDK connects to. |
| `api.url`, `api.oauthUrl`, `api.clientId`, `api.clientSecret` | No | Liveness API credentials. With these, the app creates a new session for every check. Without them, you paste a session ID into the app. You can use `api.apiKey` (base64 of `clientId:clientSecret`) instead of the client ID and secret. |
| `api.engineApiName` | For Engine API results | What the Engine API calls this Liveness environment (the `api` field of `upload_liveness`), for example `staging-au-v3`. |
| `session.sessionId`, `session.txId` | No | A session to fill in when the environment has no API credentials. |

### `engineApi`: Engine API environments

```json
{
  "id": "au-staging",
  "name": "AU Staging",
  "url": "https://api.au.staging.engine.idkit.co",
  "clientId": "<client id>",
  "clientSecret": "<client secret>"
}
```

All five fields are required.

If something in the file is missing or wrong, the app shows a yellow note at the top of the page that says what to fix.

## Use the app

1. Choose a **Liveness environment**.
2. Under **Session**, create a new session or paste your own.
3. Under **Show the result from**, choose:
   - **Liveness SDK** to see whether the face and smile steps passed in the browser.
   - **Engine API** to upload the session to the Engine API and see its overall result. This includes the device behaviour check. Choose what to send as `ignore_device_behaviour`. On the result page you can ask again with the other values.
4. Select **Start check** and follow the instructions on screen.

The settings are saved in the page address, so you can share a link that opens with the same setup.

### Advanced

- **Device behaviour check**: switch between the standard SDK and a build with the device behaviour check removed.
- **Page security policy (CSP)**: test the SDK under different `Content-Security-Policy` headers. The device behaviour check needs WebAssembly, so **Block WebAssembly** is expected to fail.

## Test on a phone

The camera only works on `https://` pages or on `localhost`. The server also runs HTTPS on port 8443 with a self-signed certificate in `certs/`. It creates that certificate the first time it runs, which needs `openssl`.

1. Connect the phone to the same network as your computer.
2. Open the `https://` address that the server prints, which is also shown at the bottom of the app.
3. Accept the certificate warning.

If the macOS firewall blocks Node, run `tools/lan-relay.py` with a Python that the firewall allows. Then use port 9443 instead.

## Results log

Each run adds a row to `results/test-results.csv`: the time, device, browser, environment, settings, session ID, outcome and timings. Git ignores this file.

## Update the Web SDK

The app uses the browser build of [`idvhq/liveness-v3-web-sdk`](https://github.com/idvhq/liveness-v3-web-sdk). It's on version 5.1.0, the same code as the latest [`liveness-js-webrtc`](https://www.npmjs.com/package/liveness-js-webrtc) on npm, built from `main` at `e10c182`. (The SDK repo's own `package.json` still says 3.3.1.)

From a checkout of the SDK repo:

```bash
git pull && npm ci && npm run build
cp dist/browser/index.js <this-app>/public/sdk/liveness.js

# Build without the device behaviour check
git apply <this-app>/docs/no-device-behaviour.patch && npm run build
cp dist/browser/index.js <this-app>/public/sdk/liveness-no-dbe.js
git checkout src/client.ts
```

Then update the version labels in `public/lib/sdk-loader.js`.

## Preview the screens without a camera

Add `&preview=` to the address with `capture`, `pass`, `fail`, `camera` or `engine-api`. Preview runs aren't logged.

## Files

| Path | Contents |
|---|---|
| `server/` | The Node server (no dependencies). It serves `public/` and calls the Liveness and Engine APIs. |
| `public/` | The page, styles and script, plus the SDK builds in `public/sdk/`. |
| `environments.example.json` | A template for `environments.json`. |
| `docs/SDK.md` | The Web SDK API reference. |
| `tools/lan-relay.py` | A workaround for when the macOS firewall blocks phone testing. |
