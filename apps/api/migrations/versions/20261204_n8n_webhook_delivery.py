"""Track n8n webhook hand-offs on the notification outbox.

The optional n8n add-on queues a 'webhook' row instead of the built-in email.
These nullable columns record the hand-off id and n8n's delivery callback;
email and SMS rows leave them empty.

Revision ID: 20261204_n8n_webhook_delivery
Revises: 20261128_tidy_schema
"""
from alembic import op
import sqlalchemy as sa


revision = '20261204_n8n_webhook_delivery'
down_revision = '20261128_tidy_schema'
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table('notification_outbox') as batch:
        batch.add_column(sa.Column('delivery_id', sa.String(length=36), nullable=True))
        batch.add_column(sa.Column('callback_status', sa.String(length=20), nullable=True))
        batch.add_column(sa.Column('callback_error', sa.Text(), nullable=True))
        batch.add_column(sa.Column('callback_at', sa.DateTime(), nullable=True))
        batch.create_index('ix_notification_outbox_delivery_id', ['delivery_id'], unique=True)


def downgrade():
    with op.batch_alter_table('notification_outbox') as batch:
        batch.drop_index('ix_notification_outbox_delivery_id')
        batch.drop_column('callback_at')
        batch.drop_column('callback_error')
        batch.drop_column('callback_status')
        batch.drop_column('delivery_id')
