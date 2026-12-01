# Liveness JS WebRTC V5

Browser SDK for server-side face liveness detection over WebRTC.

The SDK opens a Socket.IO control channel to a Liveness engine, negotiates a
mediasoup WebRTC transport, and streams the user's camera to the server. All
detection (face presence, smile, head turns) happens **server-side** — the
browser only drives the flow and renders the local preview.

---

## Table of contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Quick start](#quick-start)
- [API reference](#api-reference)
  - [`createSession(url, options)`](#createsessionurl-options)
  - [`detect(action, options)`](#detectaction-options)
  - [`close()`](#close)
  - [`observer`](#observer)
- [Actions](#actions)
- [Errors](#errors)
- [Full TypeScript example](#full-typescript-example)
- [Notes and limitations](#notes-and-limitations)

---

## Requirements

- A browser with WebRTC and `getUserMedia` support (Chrome, Safari, Firefox, Edge).
- **A secure context.** `getUserMedia` only works on `https://` or `http://localhost`.
  The repo ships `cert.pem` / `key.pem` for local HTTPS testing.
- A `session_id` and `tx_id` issued by your backend from the Liveness API.
- A `<video>` element to render the local camera preview.

## Installation

### npm

```bash
npm install liveness-js
```

```ts
import * as Liveness from 'liveness-js';
```

### Script tag

The bundle is UMD and exposes a global `Liveness` singleton:

```html
<script src="dist/index.js"></script>
<script>
  console.log(Liveness); // the SDK instance
</script>
```

> The module exports a **singleton instance**, not a class. There is one
> liveness session per page at a time.

## Quick start

```html
<video id="videoInput" width="100%" height="100%" autoplay muted playsinline></video>
```

```js
const videoElement = document.getElementById('videoInput');

const sessionId = await Liveness.createSession(
  'wss://engine.au.staging.v3.liveness.idkit.io',
  {
    videoElement,
    auth: {
      session_id: '509cc15c-b969-472c-bbb1-bd1f19dc4b5e',
      tx_id: '0a5cdb53-c9ca-4f39-b8b0-e9d4414273fa',
    },
  }
);

Liveness.observer.on('error', (err) => console.error(err));

await Liveness.detect('face',  { retry: true, timeout: 8000 });
await Liveness.detect('smile', { retry: true, timeout: 8000 });

await Liveness.close();
```

---

## API reference

### `createSession(url, options)`

Connects to the engine, runs device-behaviour collection, requests camera
access, and starts streaming.

```ts
createSession(url: string, options: SessionOptions): Promise<string>
```

**Parameters**

| Name | Type | Required | Description |
|---|---|---|---|
| `url` | `string` | yes | `wss://` URL of the Liveness engine. |
| `options.videoElement` | `HTMLVideoElement` | yes | Element the local camera stream is attached to. |
| `options.auth` | `{ session_id: string; tx_id: string }` | yes | Credentials issued by your backend; passed to the engine as the Socket.IO auth payload. |
| `options.mediaConstraints` | `MediaStreamConstraints` | no | Overrides the constraints the server supplies for `getUserMedia`. |

Any other keys are forwarded to the underlying Socket.IO client. The transport
is forced to `websocket`, with reconnection enabled (up to 5 attempts,
1s–5s backoff).

**Returns** — a promise resolving to the **session ID** string once the media
transports are up and the server has acknowledged `start`.

Do not call `detect()` before this promise resolves.

> Before the camera is touched, the SDK runs a server-driven device-behaviour
> collection step. It is capped by a 45-second fallback timer, so a server that
> never completes this step will not block the session indefinitely.

**Example**

```js
const sessionId = await Liveness.createSession('wss://engine.us.v3.liveness.idkit.io', {
  videoElement: document.getElementById('videoInput'),
  auth: { session_id: SESSION_ID, tx_id: TX_ID },
});
```

---

### `detect(action, options)`

Asks the engine to evaluate a single liveness action and waits for the result.

```ts
detect(
  action: 'face' | 'smile' | 'head_left' | 'head_right',
  options?: {
    timeout?: number;        // default 8000 (ms)
    retry?: boolean;         // default false
    onRepeat?: () => void;
  }
): Promise<void>
```

**Options**

| Name | Type | Default | Description |
|---|---|---|---|
| `timeout` | `number` | `8000` | Milliseconds to wait for the action before failing. |
| `retry` | `boolean` | `false` | On timeout, run the action **one** more time with the same timeout before rejecting. |
| `onRepeat` | `() => void` | — | Called just before the retry attempt. Use it to update your prompt ("Smile again"). |

**Resolution**

- **Resolves** (with no value) when the server reports the action as passed.
- **Rejects** when the action times out — after the retry, if `retry: true`.
  The rejection carries **no error value**, so write `.catch(() => …)` or a bare
  `try/catch`; don't rely on reading properties off the caught value.
- Rejects with `Error('Socket not initialized.')` if called before
  `createSession()` resolves.

Actions are sequential — run one `detect()` at a time and await it.

**Example**

```js
await Liveness.detect('smile', {
  retry: true,
  timeout: 15000,
  onRepeat: () => { prompt.textContent = 'Please smile again'; },
});
```

---

### `close()`

Tears down the WebRTC transports and the socket, and releases the camera.

```ts
close(): Promise<void>
```

Always call it — on success **and** on failure — before showing your result
screen. Rejects if teardown fails.

```js
try {
  await Liveness.close();
} catch (error) {
  console.error('Failed to close liveness session:', error);
}
```

---

### `observer`

A small event emitter for out-of-band session events.

```ts
Liveness.observer.on(name, handler);
Liveness.observer.off(name, handler);
```

| Event | Payload | Emitted when |
|---|---|---|
| `opened` | `true` | The engine has acknowledged `start`; the stream is live. |
| `error` | `Error \| { code, message }` | A transport error, or a server-side `issue` (e.g. the frame quality is unusable). |

`error` can fire at any point during the session, including mid-`detect()`.
Treat it as fatal: surface the message and reset your UI.

```js
Liveness.observer.on('error', (err) => {
  alert(err.message);
  resetUI();
});
```

> Handlers are invoked with the emitted parameters. `off()` requires the same
> function reference you passed to `on()`.

---

## Actions

| Action | Prompt the user to… |
|---|---|
| `face` | Position their face within the frame. |
| `smile` | Give a big smile. |
| `head_left` | Turn their head to the left. |
| `head_right` | Turn their head to the right. |

A typical flow is `face` → `smile`. For a stronger challenge, add a randomly
chosen head turn so the sequence isn't predictable:

```js
const side = Math.random() < 0.5 ? 'head_left' : 'head_right';
await Liveness.detect('face', { retry: true });
await Liveness.detect(side,   { retry: true });
await Liveness.detect('smile',{ retry: true });
```

## Errors

| Code | Meaning | Handling |
|---|---|---|
| `E01` | `Authentication` — `session_id` / `tx_id` rejected by the engine. | Rejected by `createSession()`. Issue fresh credentials from your backend. |
| — | `Socket not initialized.` | `detect()` was called before `createSession()` resolved. |
| — | Bare rejection from `detect()` | The action timed out. Not an exception object — catch without inspecting it. |
| — | `connect_error` | Wrong engine URL, TLS failure, or the engine is unreachable. |

Camera failures (`NotAllowedError`, `NotFoundError`) surface as a rejection
from `createSession()` — the user denied permission or has no camera.

## Full TypeScript example

```ts
import * as Liveness from 'liveness-js';

const STEP_TIMEOUT_SECONDS = 15.0;

const detect = (action: 'face' | 'smile') =>
  Liveness.detect(action, {
    retry: true,
    timeout: STEP_TIMEOUT_SECONDS * 1000,
  });

async function handleCompletion(resultPassed: boolean = false) {
  // Show your loading UI…

  try {
    await Liveness.close();

    if (resultPassed) {
      // Your UI for a pass…
    } else {
      // Your UI for a fail…
    }
  } catch (error) {
    console.error('Failed to close liveness session:', error);
  }
}

export async function start(props: {
  videoElement: HTMLVideoElement;
  sessionId: string;
  txId: string;
  skipSmileCheck: boolean;
}) {
  try {
    await Liveness.createSession('wss://engine.au.staging.v3.liveness.idkit.io', {
      videoElement: props.videoElement,
      auth: { session_id: props.sessionId, tx_id: props.txId },
    });

    Liveness.observer.on('error', (err: any) => console.error(err));

    await detect('face');
    // Face detected successfully — update your UI.

    if (!props.skipSmileCheck) {
      await detect('smile');
      // Smile detected successfully — update your UI.
    }

    await handleCompletion(true);
  } catch (e) {
    await handleCompletion(false);
  }
}
```

## Notes and limitations

- **Singleton.** One session per page. Always `close()` before starting another.
- **Secure context required.** Serve over HTTPS or `localhost`.
- **Mirror the preview, not the stream.** Flip the local `<video>` with
  `transform: scale(-1, 1)` in CSS for a natural selfie view; the stream sent to
  the engine is unaffected.
- **`playsinline` and `muted`** are required on the `<video>` element for iOS
  Safari to render the preview inline and autoplay it.
- The SDK disconnects the socket on `beforeunload`, but that is a safety net —
  call `close()` explicitly.
- Results are held server-side. The final pass/fail verdict for a transaction
  should be fetched by **your backend** from the Liveness API using the
  `session_id`; do not treat the browser outcome as the authoritative result.

