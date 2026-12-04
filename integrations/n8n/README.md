# MunLink n8n add-on: resident email updates

An optional add-on for **local development**. When a resident submits a document request, or staff change its status, MunLink hands the resident's email update to an [n8n](https://n8n.io) workflow. n8n asks Google Gemini to write a short, friendly message, sends it with Gmail, logs a row in Google Sheets and tells MunLink whether the email went out.

A resident always gets **exactly one email per update**. If n8n fails, can't be reached, or never reports back, MunLink sends its own built-in email instead.

With `N8N_WEBHOOK_ENABLED=false` (the default) nothing changes: MunLink sends its built-in emails as before. SMS is never affected. Production (Render) keeps the add-on off.

## How it works

```mermaid
flowchart LR
    A[Resident or staff action] --> B[MunLink API<br/>queues a webhook row<br/>in notification_outbox]
    B -->|background thread,<br/>signed POST| C[n8n webhook]
    C --> D{Signature OK?}
    D -->|no| X[401]
    D -->|yes, answer 202| E[Gemini writes<br/>the message]
    E --> F[Gmail sends it]
    F --> G[Callback: delivered]
    E -.->|error| H[Callback: failed]
    F -.->|error| H
    G --> S[Google Sheets log row]
    H --> S
    G --> B
    H --> B
    B -->|failed, unreachable after 5 tries,<br/>or no callback in 30 min| M[MunLink built-in email<br/>sent once]
```

In plain text: MunLink API → n8n webhook → Gemini → Gmail + Google Sheets → callback to MunLink, with MunLink's built-in email as the fallback.

### Inside MunLink

The add-on reuses the existing notification outbox (`apps/api/utils/notifications.py`, `apps/api/utils/notification_delivery.py`) rather than building a second queue.

- **Queueing.** With the add-on on, `queue_document_request_created` and `queue_document_status_change` queue one row on a new `webhook` channel instead of the `email` row. The same email preference applies: a resident with email updates off, or with no email, gets nothing, exactly as before. The dedupe key works as for email (`event:entity:resident:webhook[:status]`), so the same update is never handed off twice.
- **What the row stores.** The event to send (without the resident's name and email, which are added at send time) and the built-in email under `fallback_email`. The fallback email is never sent to n8n.
- **Delivery.** n8n is never called inside a resident's or staff member's request. The inline flush after an action skips webhook rows and wakes a background thread instead. The thread starts with the API's first request, runs every 30 seconds and whenever woken, and also handles retries, fallbacks and callback timeouts. That is why it works with only `python app.py` running, without pg_cron or a third terminal.
- **Retries.** A non-2xx answer or a network error is retried with the outbox's usual backoff (2, 4, 8 and 16 minutes; 5 attempts). After the last attempt the row is `failed` and the fallback email is queued.
- **Hand-off.** A 2xx answer marks the row `sent`, which here means "handed to n8n". MunLink then waits `N8N_CALLBACK_TIMEOUT_MINUTES` (default 30) for the callback.
- **Callback.** `delivered` closes the row. `failed`, or no callback in time, queues the fallback email. Every fallback shares one dedupe key (`...:email[:status]:fallback`), so it is sent once even if several of these happen.

New columns on `notification_outbox` (migration `20261204_n8n_webhook_delivery`, all nullable): `delivery_id`, `callback_status` (`delivered`, `failed` or `timeout`), `callback_error`, `callback_at`.

## Setup

### 1. Environment variables

Add these to the repo-root `.env` (placeholders are in [env.example.txt](../../env.example.txt)):

| Variable | Default | Purpose |
| --- | --- | --- |
| `N8N_WEBHOOK_ENABLED` | `false` | Turns the add-on on |
| `N8N_WEBHOOK_URL` | (empty) | `http://localhost:5678/webhook/munlink-resident-updates` |
| `N8N_WEBHOOK_SECRET` | (empty) | 32+ characters; signs every event |
| `N8N_CALLBACK_SECRET` | (empty) | 32+ characters; n8n sends it back on the callback |
| `N8N_CALLBACK_TIMEOUT_MINUTES` | `30` | Wait this long for the callback before the fallback email |

Generate each secret with:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

The add-on stays off unless the flag is `true`, the URL is set, and **both** secrets have at least 32 characters. Restart `python app.py` after changing them.

### 2. Run n8n with Docker

```powershell
docker compose --profile n8n up -d
```

This starts n8n 3.4.3 next to the database, on http://localhost:5678 (bound to your computer only), with its data in the `munlink-n8n-data` volume and the timezone set to `Asia/Manila`. Plain `docker compose up -d` still starts only the database. Open http://localhost:5678 and create the owner account the first time.

**Networking.**

- MunLink calls n8n at `http://localhost:5678/webhook/munlink-resident-updates`. While you test in the editor ("Execute workflow"), n8n listens on `/webhook-test/...` instead, for 120 seconds; point `N8N_WEBHOOK_URL` there only for that test.
- n8n runs inside Docker, where `localhost` means the container itself. It calls MunLink back at `http://host.docker.internal:5000/internal/n8n/delivery-status`. `app.py` listens on `0.0.0.0`, so the container can reach it. If you change `PORT`, compose uses the new port.

**What compose sets for n8n, and why.** The "Verify signature" Code node needs Node's `crypto` module and the webhook secret.

- `NODE_FUNCTION_ALLOW_BUILTIN=crypto` allows only `crypto`; n8n blocks every module by default.
- `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` lets workflows read `$env`. In n8n 3.x it defaults to `true`. Because this exposes the container's environment to every workflow, compose passes in only `MUNLINK_WEBHOOK_SECRET` (copied from `N8N_WEBHOOK_SECRET` in your `.env`) and `MUNLINK_CALLBACK_URL`. Keep this n8n on your own computer.
- `N8N_DIAGNOSTICS_ENABLED=false` stops n8n's usage telemetry.

The secret never appears in the workflow file. Compose passes only the values listed in `compose.yaml` into the container, so MunLink's own `N8N_*` settings in `.env` (read by the API) never reach n8n. n8n has its own, unrelated `N8N_WEBHOOK_URL` setting; the default (`http://localhost:5678/`) is right here, so compose doesn't set it.

If you change `N8N_WEBHOOK_SECRET` or `PORT` in `.env`, run `docker compose --profile n8n up -d` again so the container picks up the new values.

### 3. Import the workflow

1. In n8n, open **Workflows**, choose **Create workflow**, then the **...** menu and **Import from file**.
2. Select `integrations/n8n/munlink-resident-updates.workflow.json`.
3. The import has no credentials. Nodes that need one show a warning until you connect it (next step).

### 4. Connect the credentials

Each node lists its credential in its **Notes**.

1. **Google Gemini** (node "Google Gemini Chat Model")
   - Get an API key at Google AI Studio (https://aistudio.google.com/app/apikey).
   - In n8n: **Credentials**, **Add credential**, **Google Gemini(PaLM) API**. Paste the key; leave the host as it is.
   - In the node, choose the credential, then pick the current Flash model from the **Model** list (the import names `models/gemini-2.5-flash`).
2. **Gmail** (node "Send email") and **Google Sheets** (node "Log to Google Sheets")
   - In Google Cloud Console, create a project, enable the **Gmail API** and the **Google Sheets API**, and configure the OAuth consent screen (External, Testing, and add your project Gmail account as a test user).
   - Create an **OAuth client ID** of type **Web application**. Add the redirect URL that n8n shows in the credential form (`http://localhost:5678/rest/oauth2-credential/callback`).
   - In n8n: add a **Gmail OAuth2 API** credential and a **Google Sheets OAuth2 API** credential with that client ID and secret, then **Sign in with Google** using the project Gmail account.
   - Use a separate project Gmail account, not your personal one.
3. **Google Sheet for the log**
   - Create a spreadsheet with a tab named `Log` and these headers in row 1: `timestamp`, `event`, `reference_number`, `status`, `result`.
   - In "Log to Google Sheets", paste the spreadsheet URL into **Document**.
4. **MunLink callback** (nodes "Report delivered" and "Report failed")
   - Add a **Header Auth** credential named `MunLink callback`: **Name** `X-N8N-Callback-Secret`, **Value** = your `N8N_CALLBACK_SECRET`.
   - Select it in both nodes.
5. **Save**, then **Publish** (activate) the workflow. Only a published workflow answers on the production `/webhook/...` URL.

## Payload and signature

MunLink sends one JSON object, serialized once as compact UTF-8 JSON. It contains exactly these keys (tests fail if any other appears):

```json
{
  "event": "document_request.status_changed",
  "event_id": "4f0c8d0e-6a0b-4c55-9c39-1f6b8a2d7e11",
  "occurred_at": "2026-12-04T08:15:00Z",
  "municipality": "Iba",
  "request": {
    "reference_number": "MLZ-2026-0001",
    "document_type": "Barangay Clearance",
    "delivery_method": "digital",
    "old_status": "processing",
    "new_status": "ready",
    "status_label": "Released: download it now",
    "rejection_reason": null
  },
  "resident": { "first_name": "Juan", "email": "juan@example.com" },
  "links": { "my_requests": "http://localhost:5173/dashboard/requests" }
}
```

- `event` is `document_request.created` or `document_request.status_changed`. A created event has `old_status: null`.
- `event_id` is the outbox row's `delivery_id`. It stays the same across retries, so n8n can ignore a repeat.
- `delivery_method` is `digital` or `pickup`.
- `status_label` uses the resident site's wording (`apps/web/src/lib/requestStatus.ts`), including the pickup and digital difference. The AI never decides what a status means.
- `rejection_reason` is filled only for `rejected` and `barangay_rejected`; staff notes on other changes are never sent.

**Headers.**

| Header | Value |
| --- | --- |
| `X-MunLink-Event` | the event name |
| `X-MunLink-Delivery-Id` | the row's `delivery_id` |
| `X-MunLink-Timestamp` | Unix seconds |
| `X-MunLink-Signature` | `sha256=` + hex HMAC-SHA256 of `timestamp + "." + raw_body`, keyed with `N8N_WEBHOOK_SECRET` |

**Verifying it** (what the "Verify signature" node does):

1. Read the raw body. The Webhook node's **Raw Body** option keeps the exact bytes.
2. Reject a timestamp more than 5 minutes from now; this stops replays.
3. Compute `sha256=` + HMAC-SHA256 of `timestamp + "." + raw_body` with the same secret.
4. Compare it with `X-MunLink-Signature` in constant time (`crypto.timingSafeEqual`). On any failure, answer 401 and stop.

The same check in Python:

```python
import hashlib, hmac

def verify(secret: str, timestamp: str, raw_body: bytes, signature: str) -> bool:
    expected = 'sha256=' + hmac.new(secret.encode(), timestamp.encode() + b'.' + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)
```

**Callback.** `POST /internal/n8n/delivery-status` with header `X-N8N-Callback-Secret` and body:

```json
{ "delivery_id": "4f0c8d0e-...", "status": "delivered", "channel": "gmail" }
{ "delivery_id": "4f0c8d0e-...", "status": "failed", "error": "Gmail quota exceeded" }
```

| Answer | When |
| --- | --- |
| 200 | Recorded. A repeat returns `"changed": false` and changes nothing |
| 400 | Missing `delivery_id`, or `status` is not `delivered` or `failed` |
| 401 | Missing or wrong secret |
| 404 | Unknown `delivery_id`, or `N8N_CALLBACK_SECRET` isn't set |
| 429 | More than 120 calls a minute |

Each recorded callback writes an audit log entry (`actor_role='system'`, action `n8n_delivery_status`).

## Privacy (Data Privacy Act of 2012, RA 10173)

MunLink sends only what the email needs.

- **Shared with n8n:** the fields in the payload above: event type and id, timestamp, municipality name, request reference number, document type, delivery method, old and new status, status label, the rejection reason, the resident's first name and email, and a link to the requests page.
- **Never shared:** ID images, selfies, addresses, birthdates, phone numbers, last names, file or document URLs, passwords, internal user or request IDs, payment details, and staff notes on non-rejection changes.
- **Shared with Gemini:** only document type, status label, delivery method, municipality and rejection reason. Gemini never sees the resident's name or email; the workflow adds "Hi {first name}," itself.
- **Google Sheets:** timestamp, event, reference number, status and result. No names or emails.
- **n8n's own storage:** the workflow does not save successful executions (Workflow settings, "Save successful production executions": none). Failed executions are kept so you can debug them, and they contain the payload; delete them when you are done.

Things to keep in mind:

- **The rejection reason is free text typed by staff.** Ask staff not to put personal details in it, because it goes to n8n and Gemini.
- **Gemini's free tier.** Google's terms for the free tier of the Gemini API allow Google to use prompts and responses to improve its products. Check the current terms before using it with real residents, or use a paid tier.
- **Local only.** This setup is for development and demonstrations. Running it for real residents would need a hosted n8n with HTTPS, a data-sharing review and the LGU's approval.

## End-to-end test (local)

1. Set the five variables in `.env`, start n8n (`docker compose --profile n8n up -d`), import the workflow, connect the credentials and publish it.
2. Start MunLink: `cd apps/api; python app.py` and `npm run dev`. The API log shows "n8n add-on on: background delivery started" after the first request.
3. Sign in to the resident site as a `@munlink.test` resident whose email is an inbox you can read (change it in the admin site or the database if needed). Submit a document request.
4. Within a few seconds, n8n's **Executions** tab shows a run, the inbox receives the Gemini-written email, and the `Log` sheet gets a row with `result` = `delivered`.
5. In the admin site, change the request's status (for example, to processing, then ready). Each change sends one email and adds one row.
6. **Fallback check.** Stop n8n (`docker compose stop n8n`) and change the status again. MunLink retries for about 30 minutes (2, 4, 8 and 16 minutes apart), then sends its built-in email once. To check faster, set `N8N_CALLBACK_TIMEOUT_MINUTES=1`, or look at the outbox row:

   ```sql
   SELECT channel, status, attempts, last_error, callback_status, dedupe_key
   FROM notification_outbox ORDER BY id DESC LIMIT 5;
   ```

7. Start n8n again (`docker compose start n8n`).

Automated tests (no real n8n): `apps/api/venv/Scripts/python.exe -m pytest apps/api/tests/test_n8n_webhook.py -q`.

## Screenshots

Add yours here.

- [ ] The workflow in the n8n editor
- [ ] A successful execution
- [ ] The resident email in Gmail
- [ ] The Google Sheets log
- [ ] A fallback email after stopping n8n
