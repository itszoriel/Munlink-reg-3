"""Close the Supabase Data API (REST and GraphQL) to the anon and authenticated roles.

The API talks to Postgres directly as the `postgres` role, which bypasses row
level security. Nothing in MunLink uses Supabase Auth or the auto-generated
REST/GraphQL API, yet every public table had a policy `USING (true)` for the
`public` role plus full grants for `anon` and `authenticated`. Anyone holding
the project's anon key could therefore read and change every row, including
users.password_hash and ID file paths.

This migration:
- drops every row-level policy in the public schema (no policy = deny for
  anon/authenticated; postgres and service_role bypass RLS),
- enables RLS on every public table,
- revokes table, sequence and function privileges from anon/authenticated,
  now and for objects created later by the postgres role,
- drops the storage policy that let anyone list the public bucket (public
  object URLs keep working without it) and the unused Supabase-Auth policies
  on the private bucket.

On a plain Postgres database (local Docker, CI) the anon role does not exist
and the migration does nothing.

Revision ID: 20261128_lock_down_data_api
Revises: 20261128_fee_confirmed_id_type
"""
from alembic import op


revision = '20261128_lock_down_data_api'
down_revision = '20261128_fee_confirmed_id_type'
branch_labels = None
depends_on = None


LOCK_DOWN_SQL = r"""
DO $$
DECLARE
    r record;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        RETURN;
    END IF;

    FOR r IN SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.policyname, r.tablename);
    END LOOP;

    FOR r IN
        SELECT c.relname
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.relname);
    END LOOP;

    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;

    -- Storage policies belong to the storage service; skip quietly if this
    -- role may not change them (then remove them in the dashboard).
    BEGIN
        FOR r IN
            SELECT policyname FROM pg_policies
            WHERE schemaname = 'storage' AND tablename = 'objects'
              AND (policyname = 'Public read access' OR policyname LIKE 'manual-proofs-%')
        LOOP
            EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', r.policyname);
        END LOOP;
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'Storage policies left in place: not owner of storage.objects';
    END;
END $$;
"""


def upgrade():
    if op.get_bind().dialect.name != 'postgresql':
        return
    op.execute(LOCK_DOWN_SQL)


def downgrade():
    # Re-opening the Data API is never wanted; downgrade is a no-op.
    pass
