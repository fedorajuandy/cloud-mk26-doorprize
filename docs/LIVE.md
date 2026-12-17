# Doorprize frontend API handover

Use this guide to build the operator screen, guest experience and LED display. The examples use one isolated test database. Replace every example ID with the value returned by your server. The mode numbers below are documentation labels. Only the three string values in the live API are valid for `mode`.

| Mode         | Experience                        | Who decides the result                      | Where to save or request it   |
| ------------ | --------------------------------- | ------------------------------------------- | ----------------------------- |
| [0](#mode-0) | Classic imported roulette         | Operator frontend                           | PATCH /api/participants/batch |
| [1](#mode-1) | Live roulette                     | Operator frontend                           | POST /api/live/{id}/result    |
| [2](#mode-2) | Toggle                            | Backend checks the code and remaining quota | POST /api/live/{id}/submit    |
| [3](#mode-3) | Claw machine                      | Backend draws against stock and fixed odds  | POST /api/live/{id}/draw      |
| [4](#mode-4) | Guaranteed distribution, proposed | Unavailable                                 | No supported endpoint         |

[Setup](#launch) · [Shared registration](#registration) · [Round discovery](#catalog) · [Socket.IO](#socket) · [CMS](#cms) · [Error handling](#errors) · [Acceptance checklist](#qa)

## Who calls what

```text
Guest phone → end-user backend → doorprize REST API
Operator wheel → trusted operator backend → doorprize REST API
Doorprize Socket.IO → end-user backend → individual guest phones
Doorprize Socket.IO → controlled LED display
Same-origin admin CMS → doorprize REST API with session cookie
```

The phone frontend owns QR landing pages, guest routes, animations and result screens. The end-user backend owns session binding, guest authorisation, rate limiting and private notifications. Its phone-facing route names are for that team to define. The routes below belong to the doorprize service.

| Caller                     | Credentials                            | Scope                                                             |
| -------------------------- | -------------------------------------- | ----------------------------------------------------------------- |
| Classic operator or CMS    | `admin_session` HttpOnly cookie        | Classic participant permissions or Super Admin live configuration |
| Trusted upstream backend   | `Authorization: Bearer <LIVE_API_KEY>` | Live guest actions, roulette results and round discovery          |
| Trusted Socket.IO consumer | Handshake `auth.key`                   | Display key or upstream key, read access to any known live round  |

Never bundle the upstream key in browser code. Do not expose the general roulette result endpoint to guests. Protect the display key too. A public screen should receive a filtered feed through a trusted relay. Never forward credentials, raw rosters or the full event stream to guest phones.

## Launch

1. Install dependencies with `npm ci`. Set separate random secrets for `LIVE_API_KEY` and `LIVE_DISPLAY_KEY` in .env. Set `LIVE_DISPLAY_ORIGIN` to the LED site's origin for cross-origin polling.
2. Run `npm run db:migrate`, then `npm run build` and `npm start`. The CMS, API and Socket.IO share the same port in production and development (`npm run dev`). Proxy /socket.io/ with WebSocket upgrades to the same server behind TLS. Use one application process. Multiple replicas would require a shared event broker.
3. Super Admins configure rounds under **Live games**. Each tab manages one mode. Save a round to make it immediately usable. Edit it before the first recorded result. The frontend chooses which rounds and routes to offer, including multiple modes at once. There are no room controls.
4. Only the upstream backend should hold the API key. Give controlled LED displays the read-only display key. It grants access to event history across all rounds.

## HTTP conventions

Use the deployed origin, for example `https://doorprize.example.com`. The paths below include `/api`. Send JSON with `Content-Type: application/json` except for file uploads. JSON requests have a 64 KiB limit. GET requests have no body. Cross-origin browser writes are rejected. Use same-origin cookies for admin calls and server-to-server requests for the live integration.

The following helper runs on the **upstream server only**. Supply a trusted origin and a path selected by your own handler. Bind the player ID to the signed-in guest before making a game request.

```js
async function live(path, payload) {
  const response = await fetch(
    new URL("/api/live/" + path, process.env.DOORPRIZE_ORIGIN),
    {
      method: payload === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + process.env.LIVE_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    },
  );
  const result = await response.json();
  if (!response.ok) {
    throw Object.assign(
      new Error(result.error?.message || "Doorprize request failed"),
      {
        status: response.status,
      },
    );
  }
  return result.data;
}
```

`DOORPRIZE_ORIGIN` is an example setting on the calling backend. The helper unwraps `data`. Raw HTTP examples below include the wrapper. The JSON examples for modes 0–3 were captured from the API handler using SQLite and synthetic identities. MySQL can return large numeric values as decimal strings. Convert millisecond timestamps with `Number(started_at)` before constructing a Date. Treat participant identifiers as opaque.

<a id="mode-0"></a>

## Mode 0 — Classic imported roulette

Use the existing participants table. Classic awards do not create live rounds or emit live `doorprize` events. Resetting or exporting classic participants does not affect live results. See the [classic API guide](API_GUIDE.md) for additional filters, exports and CRUD.

### 1. Start an operator session

**`POST /api/login`** · Sign-in

```json
{
  "username": "operator",
  "password": "<operator password>"
}
```

**HTTP 200**

```json
{
  "data": {
    "id": 1,
    "username": "operator",
    "role_id": 1
  }
}
```

The response sets `admin_session`. Send it on subsequent requests using `credentials: "same-origin"`. Required permissions are `create_participants` for import, `view_participants` for the wheel and `update_participants` for saving results. Skip import if the CMS has already loaded the guest list.

### 2. Upload the roster

**`POST /api/participants/import`** · Admin session

Use multipart field `file` with one CSV or XLSX up to 20 MB. Example CSV contents follow.

```csv
unique_id,full_name,nip,unit_kerja
EMP-01,Ayu,0001,Finance
```

```js
const form = new FormData();
form.append("file", fileInput.files[0]);
const response = await fetch("/api/participants/import", {
  method: "POST",
  credentials: "same-origin",
  body: form,
});
```

Let the browser supply the multipart boundary. Import appends records. A duplicate unique ID or invalid row prevents the batch from being imported.

**HTTP 201**

```json
{
  "data": {
    "imported": 1,
    "mode": "append"
  }
}
```

### 3. Load the wheel and spin locally

**`GET /api/participants?without_prize=true&page=1&limit=100`** · Admin session · No body

**HTTP 200**

```json
{
  "data": {
    "records": [
      {
        "id": 1,
        "full_name": "Ayu",
        "no_hp": null,
        "unit_kerja": "Finance",
        "nip": "0001",
        "prize": null,
        "babak": null,
        "created_at": "2026-12-17 10:12:04",
        "updated_at": null,
        "deleted_at": null,
        "sesi": null,
        "email": null,
        "profile_picture": null,
        "unique_id": "EMP-01",
        "line": null,
        "status": null,
        "registered_at": null,
        "verified_at": null,
        "is_invalid": 0
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 100,
      "total": 1,
      "total_pages": 1
    }
  }
}
```

Fetch all pages through `pagination.total_pages` before drawing. The maximum page size is 100. The query excludes archived and invalid participants by default. Add `sesi` when eligibility is session-specific. Select by record `id`, since names and NIPs may repeat. Keep leading zeros in identifiers.

### 4. Save the prize and round

**`PATCH /api/participants/batch`** · Admin session

```json
{
  "updates": [
    {
      "id": "1",
      "prize": "Bike",
      "babak": 1,
      "sesi": 2
    }
  ]
}
```

**HTTP 200**

```json
{
  "data": {
    "updated": 1,
    "ids": ["1"]
  }
}
```

Send 1–100 distinct participant IDs per atomic batch. `babak` is the classic round and `sesi` is the session. Omitted fields stay unchanged. The batch endpoint can overwrite existing prizes. Use one operator and reconcile uncertain writes with GET /api/participants/{id} before retrying. Display the confirmed winners after success. Optional external winner delivery is covered in the [integration guide](DOORPRIZE-INTEGRATION.md).

<a id="registration"></a>

## Shared registration for modes 1–3

Registration stays open independently of games, even after a round finishes. Register once per guest. The same UUID works across all live modes. Classic records and live identities are independent.

**`POST /api/live/participants`** · Upstream backend

```json
{
  "external_id": "guest-19",
  "full_name": "Ayu",
  "phone": "081200000000",
  "seating_number": "B-04"
}
```

**HTTP 200**

```json
{
  "data": {
    "player_id": "916f8572-600a-4aaf-a1c4-84de56dea89f"
  }
}
```

All four profile fields are optional, nullable strings. Supplied strings must be nonblank after trimming and at most 255 characters. Use a stable, globally unique `external_id` from the upstream backend for safe retries. Reusing it returns the original UUID without updating the profile. A phone number alone is not a deduplication key.

**`POST /api/live/participants`** · Upstream backend

```json
{}
```

**HTTP 200**

```json
{
  "data": {
    "player_id": "9775a854-009c-4370-b650-8367f66d64b3"
  }
}
```

Each request without an external ID creates a new participant. Store `data.player_id` against the session and pass it as `id` in game bodies. Never let a phone choose another guest's UUID. For anonymous display names, use a local guest label or seat if available.

<a id="catalog"></a>

## Round discovery and screen routing

**`GET /api/live/rounds`** · Upstream backend · No body

**HTTP 200**

```json
{
  "data": [
    {
      "id": 3,
      "mode": "claw",
      "round_name": "Capsules",
      "position": 1,
      "state": "active",
      "revision": 0,
      "started_at": 1797502324633,
      "slots": 0,
      "prize": null
    },
    {
      "id": 1,
      "mode": "roulette",
      "round_name": "Gold Rush",
      "position": 1,
      "state": "active",
      "revision": 0,
      "started_at": 1797502324631,
      "slots": 1,
      "prize": "Gold 1g"
    },
    {
      "id": 2,
      "mode": "toggle",
      "round_name": "Speed",
      "position": 1,
      "state": "active",
      "revision": 0,
      "started_at": 1797502324632,
      "slots": 2,
      "prize": "Voucher"
    }
  ]
}
```

The frontend may expose one or all games. Group by `mode`, sort by ascending `position`, and use the permanent round `id` in paths and socket subscriptions. IDs 1, 2 and 3 happen to match the mode numbers in this fixture. In production any round can have any positive ID. Do not infer mode from ID.

- `active` means requests are accepted subject to quota and eligibility. No start or room-opening request is needed.
- `finished` means the roulette or toggle quota has been reached. Recover the guest's result before showing a loss.
- `slots` is the total winner quota. In claw it is zero and the actual prize is in `player.prize`.
- `started_at` records round creation time in Unix milliseconds. It does not start a synchronized phone timer. The frontend coordinates any countdown.
- `revision` tracks committed result events. Configuration edits, reordering and registration do not emit events. Refetch the catalog when returning to game selection. The catalog excludes secret codes and claw inventory.

### Restore a guest screen

Call status when entering a round, after reconnecting, and after an ambiguous response. Use the same body shape for every live mode.

**`POST /api/live/1/status`** · Upstream backend

```json
{
  "id": "916f8572-600a-4aaf-a1c4-84de56dea89f"
}
```

**HTTP 200**

```json
{
  "data": {
    "round": {
      "id": 1,
      "mode": "roulette",
      "round_name": "Gold Rush",
      "position": 1,
      "state": "active",
      "revision": 0,
      "started_at": 1797502324631,
      "slots": 1,
      "prize": "Gold 1g"
    },
    "player": {
      "id": "916f8572-600a-4aaf-a1c4-84de56dea89f",
      "full_name": "Ayu",
      "seating_number": "B-04",
      "place": null,
      "prize": null,
      "outcome": null
    }
  }
}
```

| player.outcome | Guest screen                                                     |
| -------------- | ---------------------------------------------------------------- |
| null           | No recorded result. Show the current game or wait for the wheel. |
| won            | Show player.prize and player.place if available.                 |
| lost           | Show the non-winner screen or claw zonk. Do not draw again.      |

<a id="mode-1"></a>

## Mode 1 — Live roulette

### CMS setup

**`POST /api/live`** · Admin session

```json
{
  "mode": "roulette",
  "round_name": "Gold Rush",
  "slots": 1,
  "prize": "Gold 1g"
}
```

**HTTP 201**

```json
{
  "data": {
    "id": 1
  }
}
```

### Load the pool

**`GET /api/live/participants`** · Upstream backend · No body

**HTTP 200**

```json
{
  "data": [
    {
      "id": "916f8572-600a-4aaf-a1c4-84de56dea89f",
      "full_name": "Ayu",
      "seating_number": "B-04"
    },
    {
      "id": "9775a854-009c-4370-b650-8367f66d64b3",
      "full_name": null,
      "seating_number": null
    }
  ]
}
```

The pool is unpaginated and includes all live registrations, including prior winners. The operator frontend should snapshot the pool before each spin, exclude known winners in this round, and select without replacement. On operator reload, a Super Admin can retrieve the saved results through the [CMS results endpoint](#cms). The upstream backend can also reconstruct winners by replaying this round's events.

### Report the selected winner

**`POST /api/live/1/result`** · Upstream backend

```json
{
  "id": "916f8572-600a-4aaf-a1c4-84de56dea89f",
  "prize": "Gold 1g"
}
```

**HTTP 200**

```json
{
  "data": {
    "id": 1,
    "mode": "roulette",
    "round_name": "Gold Rush",
    "position": 1,
    "state": "finished",
    "revision": 1,
    "started_at": 1797502324631,
    "slots": 1,
    "prize": "Gold 1g",
    "type": "winner",
    "player": {
      "id": "916f8572-600a-4aaf-a1c4-84de56dea89f",
      "full_name": "Ayu",
      "seating_number": "B-04",
      "place": 1,
      "prize": "Gold 1g",
      "outcome": "won"
    }
  }
}
```

Use the configured prize text exactly. For multiple slots, send one request per selected UUID in draw order. Wait for each confirmation before revealing that winner. The backend checks the prize, participant, previous results and quota. It does not spin the wheel. The last award returns `state: "finished"`. There is no server spin command or separate loser event.

### Resolve the other phone

**`POST /api/live/1/status`** · Upstream backend

```json
{
  "id": "9775a854-009c-4370-b650-8367f66d64b3"
}
```

**HTTP 200**

```json
{
  "data": {
    "round": {
      "id": 1,
      "mode": "roulette",
      "round_name": "Gold Rush",
      "position": 1,
      "state": "finished",
      "revision": 1,
      "started_at": 1797502324631,
      "slots": 1,
      "prize": "Gold 1g"
    },
    "player": {
      "id": "9775a854-009c-4370-b650-8367f66d64b3",
      "full_name": null,
      "seating_number": null,
      "place": null,
      "prize": null,
      "outcome": "lost"
    }
  }
}
```

Show a winning screen only for the matching UUID. In a multi-winner round, earlier winners stay winners when the last event arrives. Do not classify everyone except the last winner as a loser.

<a id="mode-2"></a>

## Mode 2 — Toggle

### CMS setup

**`POST /api/live`** · Admin session

```json
{
  "mode": "toggle",
  "round_name": "Speed",
  "slots": 2,
  "prize": "Voucher",
  "codes": ["0123", "7294"]
}
```

**HTTP 201**

```json
{
  "data": {
    "id": 2
  }
}
```

One code can be shared by all slots, for example `"codes": ["0123"]` with `"slots": 2`. Alternatively provide one distinct code per slot. Each distinct code can be claimed once, in any order. Submit 1–32 ASCII digits as a string to preserve leading zeros. The guest UI owns the visible digits and their arrangement. The API does not expose a scrambled puzzle or the answer key to guests.

### Incorrect or already claimed sequence

**`POST /api/live/2/submit`** · Upstream backend

```json
{
  "id": "916f8572-600a-4aaf-a1c4-84de56dea89f",
  "code": "3210"
}
```

**HTTP 200**

```json
{
  "data": {
    "correct": false
  }
}
```

Keep the input enabled for a retry if the round remains active. There is no Socket.IO message for this response. Rate-limit guesses on the upstream backend.

### First accepted answer

**`POST /api/live/2/submit`** · Upstream backend

```json
{
  "id": "916f8572-600a-4aaf-a1c4-84de56dea89f",
  "code": "7294"
}
```

**HTTP 200**

```json
{
  "data": {
    "id": 2,
    "mode": "toggle",
    "round_name": "Speed",
    "position": 1,
    "state": "active",
    "revision": 1,
    "started_at": 1797502324632,
    "slots": 2,
    "prize": "Voucher",
    "type": "winner",
    "player": {
      "id": "916f8572-600a-4aaf-a1c4-84de56dea89f",
      "full_name": "Ayu",
      "seating_number": "B-04",
      "place": 1,
      "prize": "Voucher",
      "outcome": "won"
    },
    "correct": true,
    "rank": 1
  }
}
```

Rank follows server acceptance order under a round lock. The code's array index and the phone's clock do not determine rank. One guest can win only once in a round.

### Final available slot

**`POST /api/live/2/submit`** · Upstream backend

```json
{
  "id": "9775a854-009c-4370-b650-8367f66d64b3",
  "code": "0123"
}
```

**HTTP 200**

```json
{
  "data": {
    "id": 2,
    "mode": "toggle",
    "round_name": "Speed",
    "position": 1,
    "state": "finished",
    "revision": 2,
    "started_at": 1797502324632,
    "slots": 2,
    "prize": "Voucher",
    "type": "winner",
    "player": {
      "id": "9775a854-009c-4370-b650-8367f66d64b3",
      "full_name": null,
      "seating_number": null,
      "place": 2,
      "prize": "Voucher",
      "outcome": "won"
    },
    "correct": true,
    "rank": 2
  }
}
```

### Submission after quota

**`POST /api/live/2/submit`** · Upstream backend

```json
{
  "id": "916f8572-600a-4aaf-a1c4-84de56dea89f",
  "code": "0123"
}
```

**HTTP 409**

```json
{
  "error": {
    "message": "Wrong mode or quota reached."
  }
}
```

Stop submitting and read status. A 409 can also mean the guest already won. Never treat it as proof of a loss.

<a id="mode-3"></a>

## Mode 3 — Claw machine

### Configure stock and chances in the CMS

**`POST /api/live`** · Admin session

```json
{
  "mode": "claw",
  "round_name": "Capsules",
  "inventory": [
    {
      "prize": "A",
      "amount": 10,
      "percentage": 10
    },
    {
      "prize": "B",
      "amount": 5,
      "percentage": 5
    },
    {
      "prize": "C",
      "amount": 1,
      "percentage": 1
    }
  ]
}
```

**HTTP 201**

```json
{
  "data": {
    "id": 3
  }
}
```

For 100 guests, 10 units of A, 5 of B and 1 of C give a maximum of 16 prizes. The example assigns 10%, 5% and 1% per attempt. Stock and percentage are separate settings. The backend draws a random integer from 0 through 9,999.

| Interval in this configuration | Outcome while in stock | Initial chance |
| ------------------------------ | ---------------------- | -------------- |
| 0–999                          | A                      | 10%            |
| 1,000–1,499                    | B                      | 5%             |
| 1,500–1,599                    | C                      | 1%             |
| 1,600–9,999                    | Zonk                   | 84%            |

A win decrements its prize stock once. Sold-out intervals become zonk. If C sells out first, zonk becomes 85%. Odds for A and B stay unchanged. When all prizes run out, new participants can still draw and receive zonk. The round stays active. This distribution can leave unawarded prizes even after 100 plays.

### Catch action and zonk response

Disable the catch control while the request is in flight. Send only the UUID. The claw animation can begin immediately, but wait for the backend before showing the capsule contents.

**`POST /api/live/3/draw`** · Upstream backend

```json
{
  "id": "916f8572-600a-4aaf-a1c4-84de56dea89f"
}
```

**HTTP 200**

```json
{
  "data": {
    "id": 3,
    "mode": "claw",
    "round_name": "Capsules",
    "position": 1,
    "state": "active",
    "revision": 1,
    "started_at": 1797502324633,
    "slots": 0,
    "prize": null,
    "type": "result",
    "player": {
      "id": "916f8572-600a-4aaf-a1c4-84de56dea89f",
      "full_name": "Ayu",
      "seating_number": "B-04",
      "place": null,
      "prize": null,
      "outcome": "lost"
    }
  }
}
```

### Winning response for another guest

**`POST /api/live/3/draw`** · Upstream backend

```json
{
  "id": "9775a854-009c-4370-b650-8367f66d64b3"
}
```

**HTTP 200**

```json
{
  "data": {
    "id": 3,
    "mode": "claw",
    "round_name": "Capsules",
    "position": 1,
    "state": "active",
    "revision": 2,
    "started_at": 1797502324633,
    "slots": 0,
    "prize": null,
    "type": "result",
    "player": {
      "id": "9775a854-009c-4370-b650-8367f66d64b3",
      "full_name": null,
      "seating_number": null,
      "place": null,
      "prize": "A",
      "outcome": "won"
    }
  }
}
```

Read `data.player.prize` for the award. The top-level `data.prize` and `player.place` are null for claw, including wins. The server persists both wins and losses. Stock and the outcome commit together.

### Repeat attempt

**`POST /api/live/3/draw`** · Upstream backend

```json
{
  "id": "916f8572-600a-4aaf-a1c4-84de56dea89f"
}
```

**HTTP 409**

```json
{
  "error": {
    "message": "Participant already has a result."
  }
}
```

Each UUID receives one attempt per round, including zonk. Restore the saved outcome via status if an animation is interrupted. A new round has separate stock and attempt limits.

<a id="mode-4"></a>

## Mode 4 — Guaranteed distribution proposal

**Unavailable in the current build.** This section assumes mode 4 refers to the proposed fixed pool of outcomes. Do not publish a mode 4 route or send a numeric mode to the API. There is no successful mode 4 request, response or socket event.

For the proposed 100-attempt pool, draw without replacement from 10 A, 5 B, 1 C and 84 zonks. All prizes would be awarded only if all 100 draws were used. Fixed percentage claw cannot guarantee this.

### Unsupported configuration and actual response

This negative test demonstrates what the current server returns if an operator tries to request guaranteed distribution. It does not create a round.

**`POST /api/live`** · Admin session

```json
{
  "mode": "claw",
  "distribution": "guaranteed",
  "attempts": 100,
  "inventory": [
    {
      "prize": "A",
      "amount": 10,
      "percentage": 10
    },
    {
      "prize": "B",
      "amount": 5,
      "percentage": 5
    },
    {
      "prize": "C",
      "amount": 1,
      "percentage": 1
    }
  ]
}
```

**HTTP 422**

```json
{
  "error": {
    "message": "Request: Unrecognized keys: \"distribution\", \"attempts\""
  }
}
```

<a id="socket"></a>

## Socket.IO v4 for the LED and upstream backend

Use the same HTTPS origin and port as the API, the default namespace and path `/socket.io/`. Install `socket.io-client` v4. Create a subscription per round. Pass a numeric round ID and the last successfully applied revision. A new display that needs complete history should start at zero.

```js
import { io } from "socket.io-client";

export function followRound(
  origin,
  key,
  roundId,
  apply,
  onError,
  initialRevision = 0,
) {
  let after = initialRevision;
  const socket = io(origin, {
    autoConnect: false,
    auth: (done) => done({ key, round_id: roundId, after }),
  });
  socket.on("connect_error", onError);
  socket.on("doorprize", (event) => {
    if (event.id !== roundId || event.revision <= after) return;
    if (event.revision !== after + 1) {
      socket.disconnect().connect();
      return;
    }
    apply(event);
    after = event.revision;
  });
  socket.connect();
  return () => socket.disconnect();
}
```

Use a synchronous, idempotent state update for `apply`. For async storage, serialize processing and persist the cursor only after saving the event. Store cursors per round with the matching display state. Disconnect when leaving a round. If a cursor is ahead of the server, reload the catalog and rebuild from zero. Invalid credentials or invalid subscriptions trigger `connect_error`.

### Example socket message

The channel is always `doorprize`. A successful live action sends the **inner HTTP data object** on that channel. Here is the raw event for the mode 1 award.

```json
{
  "id": 1,
  "mode": "roulette",
  "round_name": "Gold Rush",
  "position": 1,
  "state": "finished",
  "revision": 1,
  "started_at": 1797502324631,
  "slots": 1,
  "prize": "Gold 1g",
  "type": "winner",
  "player": {
    "id": "916f8572-600a-4aaf-a1c4-84de56dea89f",
    "full_name": "Ayu",
    "seating_number": "B-04",
    "place": 1,
    "prize": "Gold 1g",
    "outcome": "won"
  }
}
```

| Mode | event.type | Recipient handling                                                |
| ---- | ---------- | ----------------------------------------------------------------- |
| 0    | None       | Render the confirmed batch locally.                               |
| 1    | winner     | Append player to the LED winners and notify that UUID.            |
| 2    | winner     | Append player in rank order. Also includes correct=true and rank. |
| 3    | result     | Render player.outcome and player.prize. A loss is also a result.  |
| 4    | None       | Unavailable.                                                      |

The examples in modes 2 and 3 show the exact remaining socket payloads under `data`. Events are emitted after commit. The socket may arrive before the request completes. Deduplicate HTTP and socket outcomes by the pair `(id, revision)`. A phone receiving only its private outcomes will skip other guests' revision numbers. Apply the contiguous revision check only to the full round feed.

A round completion is carried by the last winner event. Reconcile other participants via status or the complete winners list. No phone number, external ID or answer code is sent in these messages.

<a id="cms"></a>

## CMS configuration and operator recovery

Use a Super Admin session. The creation requests and HTTP 201 responses appear under each live mode. There are no live room open, start, close, reset or delete calls.

| Request               | Payload                                                                                                        | Success                                                                                                     |
| --------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| GET /api/live         | None                                                                                                           | 200 with data array containing configuration, codes and inventory including remaining counts. Keep private. |
| POST /api/live        | One configuration as shown above                                                                               | 201 with `{"data":{"id":1}}` for the first round.                                                           |
| PUT /api/live/1       | Full configuration for the same mode, e.g. `{"mode":"roulette","round_name":"Final","prize":"Bike","slots":1}` | 200 with `{"data":{"id":1}}` before the first result.                                                       |
| POST /api/live/7/move | `{"direction":"up","position":2}`                                                                              | 200 with `{"data":{"id":7,"position":1}}` if there is a preceding round in that mode.                       |
| GET /api/live/2       | None                                                                                                           | 200 with saved results, shown below.                                                                        |

Round names are optional. Use 1–100 slots for roulette or toggle. Claw takes 1–30 distinct prizes, each with integer amount 1–100,000,000 and positive chance in 0.01 percentage-point increments. Total chance cannot exceed 100. Send only prize, amount and percentage on inventory writes. The server calculates remaining stock.

New rounds append within a mode. Editing preserves position. Move up or down by one using the current position. Refresh on 409. Reordering preserves existing awards and subscriptions. A recorded result locks the prize configuration.

**`GET /api/live/2`** · Admin session · No body

**HTTP 200**

```json
{
  "data": {
    "id": 2,
    "mode": "toggle",
    "round_name": "Speed",
    "position": 1,
    "state": "finished",
    "revision": 2,
    "started_at": 1797502324632,
    "slots": 2,
    "prize": "Voucher",
    "results": [
      {
        "id": "916f8572-600a-4aaf-a1c4-84de56dea89f",
        "full_name": "Ayu",
        "seating_number": "B-04",
        "place": 1,
        "prize": "Voucher",
        "outcome": "won"
      },
      {
        "id": "9775a854-009c-4370-b650-8367f66d64b3",
        "full_name": null,
        "seating_number": null,
        "place": 2,
        "prize": "Voucher",
        "outcome": "won"
      }
    ]
  }
}
```

<a id="errors"></a>

## Error handling and retries

Errors use `{"error":{"message":"Participant not found."}}`. Import errors may also include `details` and `invalid_rows`. Branch on status and context. Human-readable messages can change.

| Status or condition        | Frontend response                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 200 and correct=false      | Toggle guess rejected. Allow another attempt while active.                                                                           |
| 400                        | Check JSON syntax, configured prize, code count or total claw percentage.                                                            |
| 401                        | Restore the admin session or check upstream credentials on the server.                                                               |
| 403                        | Check role and request origin. Do not bypass by exposing the API key.                                                                |
| 404                        | Refresh round discovery and verify the UUID belongs to this installation.                                                            |
| 409                        | Check status for an existing award, exhausted quota or prior draw. For edits or moves reload configuration.                          |
| 413 or 415                 | Check size, content type and upload format.                                                                                          |
| 422                        | Fix field types, unexpected keys, malformed UUIDs or non-digit codes.                                                                |
| 429                        | Login throttled. Wait before trying again.                                                                                           |
| Timeout, disconnect or 5xx | Show a pending state. Read status before replaying any award. Retry a live action only if unresolved, using the same UUID and round. |

If registration times out, repeat with the same external ID. Anonymous registration lacks an idempotency key. For classic batch updates, reread the affected records. On a socket reconnect, resume from the last applied revision. If the phone missed a private notification, status is authoritative.

<a id="qa"></a>

## Acceptance checklist

- [ ] Classic wheel includes every eligible page, preserves NIP zeros and removes awarded guests on refresh.
- [ ] Repeating registration with one external ID returns one UUID across games. Anonymous profiles render without crashing.
- [ ] A reordered round still uses the same API ID and Socket.IO subscription.
- [ ] Live roulette rejects a mismatched prize and duplicate winner. Multiple winners remain winners after completion.
- [ ] Toggle accepts leading zeros, rejects claimed codes and awards the final slot to only one simultaneous request.
- [ ] Claw renders wins and zonks, prevents repeat draws and never awards more than available stock.
- [ ] Replaying history restores the LED without duplicate animations. Guest phones receive only their own results.
- [ ] A lost HTTP response is reconciled through status. No proposed mode 4 control is displayed.
