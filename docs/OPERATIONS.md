# Operations

## Databases

| Environment | Database | How it is prepared |
| --- | --- | --- |
| Local development | PostgreSQL 17 in Docker (`compose.yaml`) | `python app.py` builds it from the models, stamps the migrations, loads the location fixture and creates test accounts (`apps/api/scripts/dev_setup.py`) |
| Production | Supabase (Render `DATABASE_URL`) | The API container runs `flask db upgrade heads` on every start |

The migration history has no baseline (its first revision assumes `users` already exists), so a brand-new database is built from the models and then stamped, never by replaying every migration. Location IDs matter: the scope guards and both frontends refer to Zambales (`6`), Masinloc (`113`) and every barangay by ID, so local databases load `apps/api/data/locations/locations_fixture.json`, an export of production's location tables.

To reset the local database: `docker compose down -v`, `docker compose up -d`, then start the API again.

## Database migrations

From `apps/api` with the virtual environment active:

```powershell
flask db upgrade
```

The maintained helper is:

```powershell
python scripts/run_migrations.py
```

Back up production before applying destructive or migration-heavy changes. Never edit an already-deployed migration to change its meaning; add a new revision.

## Seed data

```powershell
cd apps/api
python scripts/seed_data.py
```

Seeding retains Region 3 reference data internally. Public APIs and both frontends must still expose only the supported Zambales scope and exclude Olongapo.

Databases seeded before November 2026 have marriage-license requirements that say "resident of Porac". `python scripts/fix_marriage_license_residency.py` lists them (dry run), and `--apply` rewrites them to the current template wording.

## Superadmin bootstrap

```powershell
python apps/api/scripts/create_superadmin.py
```

Run this interactively and store the resulting credential outside the repository. Do not create credential handoff text files in Git.

## Notification worker

Continuous retry mode:

```powershell
cd apps/api
python scripts/notification_worker.py
```

Single batch:

```powershell
python scripts/notification_worker.py --once
```

The API also performs inline delivery attempts. Running the worker is still recommended so transient failures are retried.

### n8n add-on (optional, local only)

With `N8N_WEBHOOK_ENABLED=true` (plus `N8N_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET` and `N8N_CALLBACK_SECRET`, both 32+ characters), document request emails are handed to an n8n workflow through `webhook` rows on the same outbox. The API delivers those rows from a background thread that starts with its first request, so `python app.py` alone handles retries, fallbacks and callback timeouts. The inline flush never calls n8n. If n8n fails, is unreachable after 5 attempts, or doesn't call back within `N8N_CALLBACK_TIMEOUT_MINUTES`, the built-in email is queued once.

To inspect hand-offs:

```sql
SELECT id, status, attempts, last_error, callback_status, callback_at
FROM notification_outbox WHERE channel = 'webhook' ORDER BY id DESC LIMIT 20;
```

Setup, the workflow and an end-to-end test are in [integrations/n8n/README.md](../integrations/n8n/README.md). Render never sets these variables, so production keeps the add-on off.

### SMS maintenance

SMS delivery is currently paused because the PhilSMS account has no available credits. Keep `SMS_MAINTENANCE_MODE=true` so the API skips SMS attempts and the resident profile reports maintenance. After replenishing credits, configure a production API key, set `SMS_PROVIDER=philsms`, and set `SMS_MAINTENANCE_MODE=false`.

## Private storage migration

Sensitive files uploaded before the private bucket was used are still in the public bucket and referenced by public URL. The API keeps reading them, but they stay publicly reachable until they are moved. Deploy the API first, then run against dev before prod:

```powershell
# Report only
python apps/api/scripts/migrate_private_storage.py --env dev

# Copy to the private bucket and rewrite database references to storage paths
python apps/api/scripts/migrate_private_storage.py --env dev --apply

# Optional, after checking the app: also delete each public copy
python apps/api/scripts/migrate_private_storage.py --env dev --apply --delete-public

# Leftover sensitive files nobody references (old ID re-uploads, failed requests)
python apps/api/scripts/migrate_private_storage.py --env dev --orphans
python apps/api/scripts/migrate_private_storage.py --env dev --orphans --apply
```

The script uses `DEV_*` / `PROD_*` credentials (or `--env current` for the API's own `DATABASE_URL`, `SUPABASE_URL` and `SUPABASE_SERVICE_KEY`), creates the private bucket when it is missing, refuses to run if that bucket is public, and can be re-run safely. Files that exist only on an old server's local disk are reported as missing; they cannot be recovered by the script.

## Verification-image retention

Preview cleanup:

```powershell
python apps/api/scripts/cleanup_verification_images.py --dry-run
```

Run the cleanup command on a schedule after configuring `ID_RETENTION_DAYS`. It deletes ID and selfie images of residents verified (or deactivated) more than that many days ago, and clears a database reference only after the file is gone. Verified residents keep full access after their images are removed. The audit record remains after the underlying sensitive file is removed.

## Health and status

- API health: `GET /health`
- Public document verification: `GET /verify/<request_number>`

## Storage checks

- Confirm the configured upload directory is writable.
- Confirm the private bucket (`SUPABASE_PRIVATE_BUCKET`) is private and has no storage policies.
- Confirm the service key is available only to the API.
- Confirm generated PDFs can be uploaded and retrieved using the expected authorization path.
- Treat local `uploads/` as runtime data; it is gitignored.
- Uploads follow the database: production and any Supabase `DATABASE_URL` store files in Supabase; the local Docker database stores them in `uploads/`. Files saved locally while a computer used the shared database are moved with `python apps/api/scripts/upload_local_media.py` (dry run) and `--apply`.

## Operational failure triage

1. Check service health and deployment logs.
2. Verify URLs, CORS origins, and frontend build-time variables.
3. Verify the current migration heads and database connectivity.
4. Inspect pending, leased, and failed notification outbox rows.
5. Verify storage credentials and bucket permissions.
6. Reproduce with the narrowest relevant automated test.

Do not place logs, screenshots, database dumps, generated documents, or provider responses in the repository root.
