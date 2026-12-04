# AGENTS.md - MunLink Zambales (Region 3 Data-Ready)

This is the handoff guide for AI agents working in this repo. It reflects the current codebase layout and behavior.

## Project Snapshot
- Monorepo using Turborepo + npm workspaces.
- Apps:
  - `apps/api`: Flask 3 + SQLAlchemy 2 API.
  - `apps/web`: Resident/public React app.
  - `apps/admin`: Admin/superadmin React app.
  - `packages/ui`: Shared UI components.
- User-facing scope is **Zambales only**.
- Region 3 data is still seeded internally for compatibility and future rollout.

## Read First
- `CLAUDE.md` (repo operating manual and guardrails).
- `README.md` (setup and feature overview).
- `docs/PERMISSIONS.md` (role/scope matrix).
- `docs/ARCHITECTURE.md` and `docs/DESIGN.md` (architecture and frontend patterns).

## Non-Negotiable Constraints
- **Zambales-only scope is mandatory.**
  - Province ID: `6`.
  - Olongapo City is excluded: municipality ID `130`, slug `city-of-olongapo`.
- Do not expose non-Zambales provinces/municipalities in API or UI.
- Scope guards must remain enforced:
  - Backend: `apps/api/utils/zambales_scope.py`
  - Web: `apps/web/src/lib/locations.ts`
  - Admin: `apps/admin/src/lib/locations.ts`
- Admin scoping must use admin fields:
  - `admin_municipality_id`
  - `admin_barangay_id`
  - Do not use resident location fields for admin authorization scope.
- Frontend auth bootstrapping is required before protected fetches:
  - Gate on `isAuthBootstrapped`.
  - Keep session flag logic (`HAS_SESSION_KEY`) in API layers.
- Upload-capable endpoints should handle JSON and `multipart/form-data` where relevant.
- Sensitive admin actions must be auditable:
  - `apps/api/utils/admin_audit.py`
  - `apps/api/utils/audit.py`
- Never commit: `.env`, `venv/`, `node_modules/`, `dist/`, runtime uploads.

## Repo Map
- `apps/api/`: Flask API, models, migrations, scripts, utilities.
- `apps/web/`: Resident/public frontend.
- `apps/admin/`: Admin frontend (municipal, barangay, provincial, superadmin flows).
- `packages/ui/`: Shared UI components + Tailwind preset.
- `compose.yaml`: local PostgreSQL 17 database for development.
- `data/`: Region 3 reference data.
- `public/`: Static assets, including payment assets.
- `uploads/`: Runtime file storage (gitignored).

## Backend Architecture (`apps/api`)
- App entry/factory: `apps/api/app.py`
  - Registers all blueprints, CORS, security headers, health checks, `/verify/<request_number>`.
- Config: `apps/api/config.py`
  - Env-driven config, DB URL normalization, Supabase/Postgres tuning, SQLite fallback for health startup.
  - JWT cookie configuration and payment/env toggles.
- Blueprints:
  - `auth.py`
  - `admin.py`
  - `superadmin.py`
  - `provinces.py`, `municipalities.py`
  - `announcements.py`, `documents.py`, `issues.py`, `benefits.py`, `marketplace.py`
  - `special_status.py`, `internal.py`
- Key models include:
  - `User`, `Province`, `Municipality`, `Barangay`
  - `Announcement`, `DocumentType`, `DocumentRequest`
  - `Issue`, `BenefitProgram`, `BenefitApplication`
  - `Transaction`, `TransferRequest`
  - `UserSpecialStatus`, `PasswordResetToken`, `AdminAuditLog`, `NotificationOutbox`

## Frontend Architecture
### Web (`apps/web`)
- Routing: `apps/web/src/App.tsx`
  - Includes public pages, resident protected pages, `forgot-password`, `reset-password`, and `/verify/:requestNumber`.
- Auth/API layer: `apps/web/src/lib/api.ts`
- Store/bootstrap: `apps/web/src/lib/store.ts`
- Static location scope: `apps/web/src/lib/locations.ts`

### Admin (`apps/admin`)
- Routing: `apps/admin/src/App.tsx`
  - Role selector + routes for municipal/barangay/provincial/superadmin, plus password reset pages.
- Auth/API layer: `apps/admin/src/lib/api.ts`
- Store/bootstrap: `apps/admin/src/lib/store.ts`
- Static location scope: `apps/admin/src/lib/locations.ts`

### Shared UI
- `packages/ui/src/`
- `packages/ui/tailwind.preset.cjs`

## Current Core Features (Code-Backed)
- Announcements:
  - Scope-aware (`PROVINCE`, `MUNICIPALITY`, `BARANGAY`).
  - Municipality sharing is active via `shared_with_municipalities` and drives feed/detail/notification audiences for `MUNICIPALITY` announcements.
  - Registered residents can browse other valid Zambales municipality/barangay scopes explicitly; guests remain province-only for announcements.
  - `public_viewable` remains in the model/API for compatibility but does not drive feed/detail visibility.
- Documents:
  - Request lifecycle + claim/verification.
  - Fee calculation (`apps/api/utils/fee_calculator.py`).
  - Payment flows: QR Ph proof review (`manual_qr`) + office verification codes. Stripe was removed in November 2026.
- Special status module:
  - Resident apply/renew for student, PWD, senior.
  - Admin approve/reject/revoke endpoints.
- Superadmin:
  - Email/password + email 2FA flow.
  - Audit log endpoints and export.
- Privacy/auditing:
  - Sensitive resident ID document viewing is permissioned and audited.

## Storage and Uploads
- Central handler: `apps/api/utils/storage_handler.py`
- Supabase helpers: `apps/api/utils/supabase_storage.py`
- Local dev uploads default to `uploads/region3`.
- Manual payment proofs use private storage/bucket configuration.

## Notifications
- Email: Brevo transactional API over HTTPS (`apps/api/utils/email_sender.py`); without `BREVO_API_KEY`, debug and tests log emails instead of sending.
- SMS: PhilSMS integration (`apps/api/utils/sms_provider.py`).
- Outbox queue worker: `apps/api/scripts/notification_worker.py`.

## Environment
- Start from `env.example.txt`.
- Required in production:
  - `DATABASE_URL`
  - `SECRET_KEY`
  - `JWT_SECRET_KEY`
  - `ADMIN_SECRET_KEY`
- Common optional integrations:
  - `BREVO_API_KEY`, `FROM_EMAIL`, `FROM_NAME`
  - `PHILSMS_*`, `SMS_PROVIDER`
  - `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_SERVICE_KEY`
  - `MANUAL_QR_*`

## Core Commands (Do Not Invent)
From root `package.json`:
- `npm install`
- `npm run dev`
- `npm run build`
- `npm run lint`
- `npm run test`
- `npm run clean`
- `npm run setup`
- `npm run setup:all`

Running locally (the only two start commands):
- `cd apps/api; python app.py` (API; on an empty local database it builds, migrates and seeds it via `scripts/dev_setup.py`)
- `npm run dev` (web on 3000, admin on 3001)
- `docker compose up -d` once for the local database (`DATABASE_URL=postgresql://munlink:munlink@localhost:5432/munlink`)

Never point local development at the production Supabase database.

## Operational Scripts (`apps/api/scripts`)
- `create_superadmin.py` - create initial superadmin account.
- `cleanup_verification_images.py` - verification image retention cleanup.
- `migrate_private_storage.py` - move sensitive uploads from the public bucket to the private bucket (dry run by default).
- `notification_worker.py` - send queued notifications.
- `run_migrations.py` - helper for migration execution.
- `dev_setup.py` - prepares the local Docker database on `python app.py` (never touches a remote database).
- `upload_local_media.py` - one-off: moves files that only exist in the local uploads folder into Supabase and fixes their references (dry run by default).
- `seed_data.py` - seed Region 3 location/reference data.

## Tests
- Backend tests: `apps/api/tests/`
- Root runner: `npm run test`

## Deployment
- Render (free plan) via the `render.yaml` blueprint:
  - API: Docker image from `apps/api/Dockerfile`
  - Web and admin: static sites built from `apps/web` and `apps/admin`
- Deploys run only after CI passes on `main`. See `docs/DEPLOYMENT.md`.

## Agent Working Rules (Condensed)
- Follow existing patterns and file placement.
- Prefer editing existing files over adding new files.
- Remove one-off temporary scripts before finishing.
- Update `README.md` for user-visible behavior changes.
- Preserve Zambales-only constraints unless explicitly asked to expand scope.

## Useful Deep-Dive Docs
- `docs/ARCHITECTURE.md`
- `docs/PERMISSIONS.md`
- `docs/DEPLOYMENT.md`
- `docs/OPERATIONS.md`
- `docs/TESTING.md`
- `docs/SECURITY.md`
- `docs/DESIGN.md`
