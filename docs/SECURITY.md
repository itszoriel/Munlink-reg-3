# Security

## Secrets

- Store credentials in `.env` for local use and in the hosting provider's secret manager for deployment.
- Commit only placeholders to `env.example.txt`.
- Never commit account passwords, API tokens, private keys, provider responses, or credential handoff files.
- If a secret enters Git history, revoke or rotate it immediately. Deleting the current file does not invalidate the secret.

## Authentication

- Use the shared password verification helper in `apps/api/utils/auth.py`.
- Keep refresh cookies `httpOnly`, `Secure` in production, and configured with an appropriate `SameSite` policy.
- Restrict credentialed CORS to explicit web and admin origins.
- The refresh cookie is cross-site (each `*.onrender.com` host is its own site), so the double-submit CSRF cookie cannot work and `JWT_COOKIE_CSRF_PROTECT` stays off. Instead `reject_untrusted_origin` in `apps/api/app.py` refuses any POST/PUT/PATCH/DELETE whose `Origin` is not a CORS origin (`UNTRUSTED_ORIGIN`, 403), or that a browser marks `Sec-Fetch-Site: cross-site` without an `Origin`. Server-to-server callers send no `Origin` and are unaffected.
- 2FA codes are stored only as an HMAC-SHA256 digest keyed with `SECRET_KEY` and bound to the login session (`EmailVerificationCode.hash_code`). The plain code exists in memory just long enough to email it (`plain_code`). Rotating `SECRET_KEY` invalidates outstanding codes.
- Preserve rate limits on authentication, password reset, 2FA, and other abuse-prone routes.
- Protected frontend calls wait for `isAuthBootstrapped`.
- Only `access` and `refresh` JWTs authenticate requests. The verification loader in `apps/api/app.py` (`apps/api/utils/session_guard.py`) runs on every protected request and rejects other token types, tokens of missing or inactive accounts (`ACCOUNT_DISABLED`), and tokens whose login session has ended (`SESSION_REVOKED`).
- Access tokens carry their session's `family_id`. Ending a session (logout, password change or reset, refresh-token reuse, resident rejection or suspension) ends its access token immediately, not at expiry. Changing a password signs out every other device; the current one keeps working.
- Never authorize from the JWT `role` claim. Admin routes resolve the caller with `load_staff_context()` in `apps/api/utils/admin_scope.py`, which reads the current role, `is_active`, and assignment from the database, so a demoted or deactivated admin loses access on their next request.
- Email-verification links use signed `itsdangerous` tokens bound to the account's email (`apps/api/utils/auth.py`). They are never JWTs and cannot log anyone in.
- Every login path issues tokens through `_issue_session_tokens` in `apps/api/routes/auth.py`, so refresh tokens are always tracked, rotated, and checked for reuse. Superadmin access tokens last 15 minutes; others last 1 hour.
- `/refresh` fails closed: if rotation or reuse checks cannot run, no token is issued.
- Set `TRUST_PROXY_HOPS` to the number of proxies in front of the API (Render = 1) so rate limits and audit logs use the real client IP. Never read `X-Forwarded-For` directly.

## Authorization and tenant scope

- The backend is the authorization boundary.
- Admin scope comes only from `admin_municipality_id` and `admin_barangay_id`.
- Validate all incoming location identifiers against the Zambales scope.
- Apply scope filters to reads, writes, exports, notification audiences, and file access.
- Do not rely on a hidden menu item or client-provided municipality ID.

## Sensitive resident media

- Require `residents:id_view` independently from approval permissions.
- Record who viewed the file, why, when, and from which context.
- Render watermarks before display.
- Keep source files private and return them through an authorized API path.
- Apply the configured post-verification retention policy.

## Uploads

- Enforce content type, extension, size, and ownership checks.
- Generate server-side names rather than trusting client filenames. Storage folders (municipality, user, request) come from the database record, never from form fields.
- Sensitive categories go to the private bucket (`SUPABASE_PRIVATE_BUCKET`): `verification`, `document_requests`, `generated_docs`, `benefits`, `claims`, `qr_codes`, `manual-payments`, and `special_status` (`PRIVATE_CATEGORIES` in `apps/api/utils/supabase_storage.py`). The database stores their storage path, never a public or signed URL.
- Only public-safe media (profile photos, marketplace, announcements, program and issue images) uses the public bucket and public URLs.
- API responses never include storage locations of sensitive files. `User.to_dict` reports `id_documents` presence flags; residents view their own ID through `GET /api/auth/verification-docs/<id_front|id_back|selfie>`.
- Treat local and cloud storage paths consistently through the central storage handler.
- Serve stored files only through `apps/api/utils/file_streaming.py`. Objects in our Supabase project are downloaded server-side with the service key (private bucket first, public bucket only for records not yet migrated). Other remote files are fetched only from `ALLOWED_FILE_DOMAINS`, never following redirects. Responses are size-capped, sent with `Cache-Control: private, no-store`, and only PDFs and images render inline.
- The private bucket has no storage policies. Never add a public or anon read policy to it.
- Never store client-supplied file references. Document request supporting files come only from the upload endpoint, and downloads check that the path belongs to that request.
- Audit sensitive reads and administrative mutations.

## Database

- The API connects to Postgres directly as `postgres`, which bypasses row-level security. Browsers never talk to Supabase.
- The Supabase Data API (PostgREST and pg_graphql) is closed: migration `20261128_lock_down_data_api` removes every row-level policy in `public`, enables RLS on every table, and revokes table, sequence and function privileges from `anon` and `authenticated`, including default privileges for tables created later. Before it ran, a `USING (true)` policy plus full grants let anyone with the anon key read and edit `users`.
- Never add a policy or grant for `anon` or `authenticated`. If a feature ever needs the Data API, design per-row policies and review them first.
- The anon key (`SUPABASE_KEY`) is not used; leave it empty. The service key stays on the API only.
- `apps/api/tests/test_marketplace_flow.py` covers the public marketplace response: sellers appear with first name, barangay and photo only.

## n8n add-on

The optional add-on in [integrations/n8n](../integrations/n8n/README.md) is off by default and meant for local development.

- Events to n8n are signed: `X-MunLink-Signature` is `sha256=` + HMAC-SHA256 of `timestamp + "." + raw_body` with `N8N_WEBHOOK_SECRET`. The workflow rejects bad signatures and timestamps older than 5 minutes.
- `POST /internal/n8n/delivery-status` requires `X-N8N-Callback-Secret` (`N8N_CALLBACK_SECRET`, compared in constant time), returns 404 when the secret isn't configured, is rate limited, and writes an audit entry.
- The payload is an allowlist (`apps/api/tests/test_n8n_webhook.py` fails if another field appears): reference number, document type, delivery method, statuses, status label, rejection reason, municipality, and the resident's first name and email. No IDs, selfies, addresses, birthdates, phone numbers, file URLs or internal IDs.
- Gemini receives only the document type, status label, delivery method, municipality and rejection reason, never names or emails. The Gemini API's free tier may use prompts to improve Google's products; check the current terms before using real resident data.
- The local n8n container sets `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` so the signature check can read its secret; compose passes in only the two values the workflow needs.
- The workflow file holds no credentials. Gemini, Gmail, Google Sheets and the callback secret are connected in n8n's encrypted credential store.

## Payments

- Online payment is QR Ph proof review: staff compare the uploaded receipt with the treasurer account before confirming the Payment ID. There are no card payments and no payment webhooks.
- Keep proof review separate from document release.
- Make payment and document-release transitions idempotent.
- Never trust an amount, status, or document owner supplied only by the frontend.

## Review checklist

- No secret-like values in tracked files or staged diffs.
- No non-Zambales or Olongapo exposure.
- Role, permission, and jurisdiction checks are present.
- Sensitive actions are audited.
- Error responses do not reveal credentials, stack traces, or private storage paths.
- Tests cover denied access as well as successful access.
