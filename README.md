# MunLink Zambales

MunLink is a municipal digital-governance platform for residents and local-government staff. The monorepo contains a Flask API, a resident-facing React application, an admin React application, and a shared UI package.

## Scope

The public product is strictly limited to Zambales:

- Province ID: `6`
- Supported municipalities: the 13 Zambales municipalities
- Excluded municipality: Olongapo City (`130`, `city-of-olongapo`)
- Region 3 reference data remains available internally for compatibility and future expansion

Do not expose other Region 3 provinces or Olongapo through API responses, selectors, feeds, or admin scope checks. See [AGENTS.md](AGENTS.md) for the required guardrails.

## What the platform provides

- Residents can register, request and verify documents, report issues, use the marketplace, apply for benefit programs and special statuses, and receive email or SMS notifications.
- Municipal and barangay staff can work within their assigned jurisdiction, process service requests, review residents and applications, publish scoped announcements, and audit sensitive actions.
- Provincial admins can publish province-wide communications.
- Superadmins manage admin accounts through email 2FA and review platform audit logs.
- Document fees are paid at the municipal treasurer, or online by QR Ph scan-to-pay (GCash, Maya or any bank app) into the treasurer's account, confirmed by staff. There are no card payments.
- The marketplace lets verified residents sell, lend or give away items to their own town. Several residents may ask for one item; the owner proposes a meet-up and the first resident to confirm gets it. Lending records a due date. Listings show only the seller's first name and barangay.
- Every upload (marketplace, announcements, programs, receipts, concerns) uses one picker: tap or drag, paste, reorder, remove; photos are shrunk on the device first.
- Lists show skeletons while loading and refresh quietly when the tab regains focus (admin work queues also every minute).
- A public Citizen's Charter (home page and `/services`) lists every document each municipality and barangay issues online, with its fee, processing time, requirements and release method. No login is needed to browse it.
- Fees start as **provisional** (`document_types.fee_confirmed = false`) and are shown to residents with that label and a note that the issuing office confirms the final amount. Municipal and barangay admins confirm their own office's fees on the admin **Fees** page; every change is audited.
- The resident site has an English / Filipino switch (saved per device). Translations are written in place as `t('English', 'Filipino')` pairs and still need a native-speaker review.
- Registration is a four-step flow (account, address, valid ID, review) that records the ID type, accepts camera capture, shrinks photos on the device before upload, and saves a draft on the device.
- Pickup requests end in a claim stub with a QR code and a timeline (Received, Being processed, Ready for pickup, Claimed). Digital copies show Received, Being processed, Released, and can be downloaded from the moment they are released. Admins can search requests, mark several ready at once and print claim slips.

## Repository layout

```text
apps/
  api/       Flask 3 and SQLAlchemy 2 API
  web/       Resident and public React application
  admin/     Admin and superadmin React application
packages/
  ui/        Shared React components and Tailwind preset
data/        Region 3 reference data
public/      Shared static assets
scripts/     Windows development helpers
docs/        Maintained technical documentation
integrations/n8n/  Optional n8n add-on (workflow and setup guide)
```

## Requirements

- Node.js 20 and npm 9 or newer
- Python 3.12 or newer
- Docker Desktop (runs the local PostgreSQL 17 database)

Local development uses its own database in Docker. Production uses Supabase. Never point local development at the production database: records created locally would point at files and test data the live site cannot see.

## Local setup (once)

From the repository root:

```powershell
npm install
Copy-Item env.example.txt .env
docker compose up -d
```

Then fill in `SECRET_KEY`, `JWT_SECRET_KEY` and `ADMIN_SECRET_KEY` in `.env`. `DATABASE_URL` already points at the Docker database. Never commit `.env` or real provider credentials.

```powershell
cd apps/api
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
```

## Running the project

Two terminals:

```powershell
cd apps/api; python app.py
```

```powershell
npm run dev
```

The API runs on http://localhost:5000, the resident site on http://localhost:3000 and the admin site on http://localhost:3001. The Docker database starts with Docker Desktop.

The first `python app.py` against an empty local database creates the tables, applies migrations, loads every Zambales location with the same IDs as production, seeds document types, and creates test accounts (`superadmin@munlink.test`, `province@munlink.test`, `masinloc.admin@munlink.test`, `barangay.admin@munlink.test`, `juan@munlink.test`, `maria@munlink.test`) with the password in `DEV_ACCOUNT_PASSWORD`. This only ever happens for a database on your own computer.

## Commands

| Command | Purpose |
| --- | --- |
| `cd apps/api; python app.py` | Start the API (and prepare the local database on first run) |
| `npm run dev` | Start the resident and admin sites |
| `npm run build` | Build the web and admin sites |
| `npm run lint` | Lint the web and admin sites |
| `npm run test` | Run the API tests and lint |
| `docker compose up -d` | Start the local database (once; it then starts with Docker Desktop) |

Backend tests can also be run directly with `pytest` from `apps/api`.

## Branch workflow

The repository uses two long-lived branches:

| Branch | Purpose |
| --- | --- |
| `main` | Deployment-ready code. Only merge changes that have passed review and testing. |
| `testing` | Integration branch for developing and validating new features before promotion to `main`. |

Create feature branches from `testing` and merge them back into `testing` for validation. After lint, tests, and deployment checks pass, promote the tested commits to `main` through a reviewed pull request. Avoid committing unfinished experiments or unverified changes directly to `main`.

Production releases are tagged from `main` using semantic versions such as `v1.0.0`. Pushing a version tag creates the corresponding GitHub release and retains only the 10 newest GitHub deployment records.

## Configuration

Start with [env.example.txt](env.example.txt). Common integration groups are:

- Database and auth: `DATABASE_URL`, `SECRET_KEY`, `JWT_SECRET_KEY`, `ADMIN_SECRET_KEY`
- URLs and CORS: `WEB_URL`, `ADMIN_URL`, `BASE_URL`, `QR_BASE_URL`, `CORS_ALLOWED_ORIGINS`
- Email: `BREVO_API_KEY`, `FROM_EMAIL`, `FROM_NAME` (Brevo API; leave the key empty locally to print emails in the API terminal)
- SMS: `SMS_PROVIDER`, `SMS_MAINTENANCE_MODE`, `PHILSMS_API_KEY`, `PHILSMS_SENDER_ID`, `PHILSMS_BASE_URL`
- Storage: `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_SERVICE_KEY`
- Payments: `MANUAL_QR_*` (QR Ph image, account name and number shown to residents)
- Optional n8n add-on (local only, off by default): `N8N_WEBHOOK_ENABLED`, `N8N_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET`, `N8N_CALLBACK_SECRET`, `N8N_CALLBACK_TIMEOUT_MINUTES`; see [integrations/n8n](integrations/n8n/README.md)

Frontend `VITE_*` values are normally embedded at build time. The admin container also supports runtime `VITE_PUBLIC_SITE_URL` injection through `/env-config.js`.

SMS delivery is currently under maintenance because PhilSMS credits are unavailable. Keep `SMS_MAINTENANCE_MODE=true`; after replenishing credits and configuring a production API key, set it to `false` and change `SMS_PROVIDER` to `philsms`.

## Deployment

[Render](docs/DEPLOYMENT.md#render) is the primary configuration. The root [render.yaml](render.yaml) provisions `munlink-api` and the static sites `munlink-zambales` and `munlink-zambales-admin`.

The blueprint uses free plans. Supabase `pg_cron` jobs keep the API and database awake and deliver queued notifications every 5 minutes; see [Staying awake on free plans](docs/DEPLOYMENT.md#staying-awake-on-free-plans).

## Documentation

- [Documentation index](docs/README.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Permissions and scope](docs/PERMISSIONS.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Operations](docs/OPERATIONS.md)
- [Testing](docs/TESTING.md)
- [Security](docs/SECURITY.md)
- [Design system](docs/DESIGN.md)

## Security baseline

- Admin authorization uses `admin_municipality_id` and `admin_barangay_id`, never resident location fields.
- Protected frontend requests wait for `isAuthBootstrapped`.
- Sensitive ID and selfie access requires permission checks, watermarking, and audit logs.
- Upload endpoints validate scope and support multipart input where files are accepted.
- Real credentials belong only in environment variables or provider dashboards.
- The Supabase Data API (REST and GraphQL) is closed to the `anon` and `authenticated` roles: no table privileges and no row-level policies. The API connects to Postgres directly. See [Security](docs/SECURITY.md#database).

If a credential has ever been committed, removing the file is not enough: revoke or rotate the credential and rewrite or purge the affected Git history.
