"""Remove schema left behind by deleted features and index foreign keys.

Dropped (no code reads or writes them; all were empty or constant on
2026-11-28):
- tables superadmin_ip_allowlist, superadmin_sessions,
  municipality_document_type_overrides, barangay_document_type_overrides
- users.last_ip, users.last_user_agent, users.failed_login_attempts,
  users.account_locked_until, users.require_ip_allowlist
- document_types.fee_policy

Indexed: the foreign-key columns the API filters and joins on that had no
index. Names follow SQLAlchemy's `ix_<table>_<column>` so a database built
from the models matches one built from migrations.

Revision ID: 20261128_tidy_schema
Revises: 20261128_lock_down_data_api
"""
from alembic import op


revision = '20261128_tidy_schema'
down_revision = '20261128_lock_down_data_api'
branch_labels = None
depends_on = None


UNUSED_TABLES = (
    'superadmin_ip_allowlist',
    'superadmin_sessions',
    'municipality_document_type_overrides',
    'barangay_document_type_overrides',
)

UNUSED_COLUMNS = (
    ('users', 'last_ip'),
    ('users', 'last_user_agent'),
    ('users', 'failed_login_attempts'),
    ('users', 'account_locked_until'),
    ('users', 'require_ip_allowlist'),
    ('document_types', 'fee_policy'),
)

FOREIGN_KEY_INDEXES = (
    ('users', 'barangay_id'),
    ('users', 'admin_municipality_id'),
    ('users', 'admin_barangay_id'),
    ('municipalities', 'province_id'),
    ('items', 'user_id'),
    ('items', 'barangay_id'),
    ('transactions', 'item_id'),
    ('issues', 'user_id'),
    ('issues', 'barangay_id'),
    ('document_requests', 'document_type_id'),
    ('document_requests', 'barangay_id'),
    ('transfer_requests', 'user_id'),
    ('transfer_requests', 'from_municipality_id'),
    ('transfer_requests', 'to_municipality_id'),
    ('transfer_requests', 'to_barangay_id'),
    ('announcements', 'created_by'),
    ('benefit_programs', 'municipality_id'),
    ('benefit_programs', 'barangay_id'),
)


def upgrade():
    if op.get_bind().dialect.name != 'postgresql':
        return
    for table in UNUSED_TABLES:
        op.execute(f'DROP TABLE IF EXISTS public.{table} CASCADE')
    for table, column in UNUSED_COLUMNS:
        op.execute(f'ALTER TABLE public.{table} DROP COLUMN IF EXISTS {column}')
    for table, column in FOREIGN_KEY_INDEXES:
        op.execute(f'CREATE INDEX IF NOT EXISTS ix_{table}_{column} ON public.{table} ({column})')


def downgrade():
    if op.get_bind().dialect.name != 'postgresql':
        return
    for table, column in FOREIGN_KEY_INDEXES:
        op.execute(f'DROP INDEX IF EXISTS public.ix_{table}_{column}')
    # Dropped tables and columns held no data and are not restored.
