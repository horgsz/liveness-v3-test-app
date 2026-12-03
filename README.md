# Liveness V3 test app

Run a Liveness V3 check in your browser and see the result, either from the Web SDK or from the Engine API.

## Run it

You need [Node.js](https://nodejs.org) 18 or later and a camera. There's nothing to install.

```bash
npm start
```

Open http://localhost:8080. To use a phone, see [Open the app on a phone or another device](#open-the-app-on-a-phone-or-another-device).

The first time you run it, the server creates `environments.json` from `environments.example.json`. Add your credentials to that file (see below), then reload the page. You don't need to restart the server after editing it.

## Add environments and credentials

All environments live in `environments.json`. Git ignores this file, and its secrets stay on the server: the browser only sees environment names and URLs.

The file has two lists:

| List | Product | Required? | What you need it for |
|---|---|---|---|
| `livenessV3` | Liveness V3 (LV3) | Yes, at least one environment | Running a check. |
| `engineApi` | Engine API (EAPI) | No | Only for **Show the result from: Engine API**. |

What each set of credentials lets you do:

| You have | You can |
|---|---|
| An LV3 `engineUrl` only | Run checks with a session ID you paste in. |
| LV3 `livenessApi` credentials | Run checks with a new session created for each one. |
| LV3 `livenessApi` credentials and `engineApiName`, plus an `engineApi` environment | Also get results from the Engine API. |

**You don't need Engine API credentials.** Without them, the app works normally and the Engine API option shows as unavailable. You can leave the template's `engineApi` entries as they are, delete them, or set `"engineApi": []`.

Add as many entries as you need to either list.

### `livenessV3`: Liveness V3 environments

```json
{
  "id": "au-staging",
  "name": "AU Staging",
  "engineUrl": "wss://engine.au.staging.v3.liveness.idkit.io",
  "livenessApi": {
    "url": "https://api.au.staging.v3.liveness.idkit.io/v1",
    "oauthUrl": "https://<your-cognito-domain>/oauth2/token",
    "clientId": "<LV3 client id>",
    "clientSecret": "<LV3 client secret>"
  },
  "engineApiName": "staging-au-v3"
}
```

| Field | Required | What it's for |
|---|---|---|
| `id` | Yes | A short unique name, used in links. |
| `name` | Yes | What the app shows. |
| `engineUrl` | Yes | The `wss://` LV3 engine the SDK connects to. |
| `livenessApi.url`, `livenessApi.oauthUrl`, `livenessApi.clientId`, `livenessApi.clientSecret` | No | LV3 API credentials. With these, the app creates a new session for every check. Without them, you paste a session ID into the app. You can use `livenessApi.apiKey` (base64 of `clientId:clientSecret`) instead of the client ID and secret. |
| `engineApiName` | Only for Engine API results | What the Engine API calls this LV3 environment, for example `staging-au-v3`. It's sent as the `api` field of `upload_liveness`, together with the `livenessApi` credentials, so the Engine API can fetch the LV3 video. |
| `session.sessionId`, `session.txId` | No | An LV3 session to fill in when the environment has no `livenessApi` credentials. |

### `engineApi`: Engine API environments (optional)

```json
{
  "id": "au-staging",
  "name": "AU Staging",
  "url": "https://api.au.staging.engine.idkit.co",
  "clientId": "<EAPI client id>",
  "clientSecret": "<EAPI client secret>"
}
```

If you add an entry, all five fields are required. These are Engine API credentials, not LV3 ones.

If something in the file is missing or wrong, the app shows a yellow note at the top of the page that says what to fix. An `engineApi` entry with no credentials is skipped without a note.

Older files that use `liveness` and `api` instead of `livenessV3` and `livenessApi` still work.

## Use the app

1. Choose a **Liveness environment** (from `livenessV3`).
2. Under **Session**, create a new session or paste your own.
3. Under **Show the result from**, choose:
   - **Liveness SDK** to see whether the face and smile steps passed in the browser.
   - **Engine API** (optional, needs Engine API credentials) to upload the session to the Engine API and see its overall result. This includes the device behaviour check. Choose what to send as `ignore_device_behaviour`. On the result page you can ask again with the other values.
4. Select **Start check** and follow the instructions on screen.

The settings are saved in the page address, so you can share a link that opens with the same setup.

### Advanced

- **Device behaviour check**: switch between the standard SDK and a build with the device behaviour check removed.
- **Page security policy (CSP)**: test the SDK under different `Content-Security-Policy` headers. The device behaviour check needs WebAssembly, so **Block WebAssembly** is expected to fail.

## Open the app on a phone or another device

`npm start` only accepts connections from your own computer. To open the app on a phone, tablet or another computer on the same network, run:

```bash
npm run host
```

It prints an address for other devices, for example `https://192.168.1.100:8443`. Then, on the other device:

1. Connect to the same Wi-Fi as your computer.
2. Open the address. It's also shown at the bottom of the app on your computer.
3. Accept the certificate warning, then allow the camera.

While it runs, anyone on your network can open the app and create sessions with your credentials, so stop it with Ctrl+C when you've finished.

Other devices need `https://` to use the camera, so `npm run host` also serves HTTPS on port 8443 with a self-signed certificate in `certs/`. It creates the certificate the first time, which needs `openssl`. If port 8080 is in use, run `PORT=8091 npm run host`. HTTPS then uses port 8454.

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
| `tools/lan-relay.py` | A workaround for when the macOS firewall blocks other devices. |
