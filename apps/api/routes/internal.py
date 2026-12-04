"""
Internal endpoints called by scheduled jobs (Supabase pg_cron through pg_net)
and by the optional n8n add-on.

They are not for browsers: every call must carry the shared secret in the
``X-Cron-Secret`` header. The secret lives in Supabase Vault as
``munlink_internal_cron_secret`` (created by scripts/schedule_db_cron.py, so
nobody ever has to see or copy it); ``INTERNAL_CRON_SECRET`` can override it.
With neither available the endpoints are disabled.

``/internal/n8n/delivery-status`` uses its own secret, ``N8N_CALLBACK_SECRET``,
sent by n8n in the ``X-N8N-Callback-Secret`` header.
"""
from __future__ import annotations

import hmac
import time

from flask import Blueprint, current_app, jsonify, request
from sqlalchemy import text

from apps.api import limiter

internal_bp = Blueprint('internal', __name__, url_prefix='/internal')


def _limit(limit_string: str):
    """Apply rate limit if limiter is available."""
    def decorator(f):
        if limiter:
            return limiter.limit(limit_string)(f)
        return f
    return decorator

MAX_ITEMS_PER_RUN = 100
VAULT_SECRET_NAME = 'munlink_internal_cron_secret'
_VAULT_TTL_SECONDS = 300
_vault_cache: dict[str, object] = {'value': '', 'expires': 0.0}


def _vault_secret() -> str:
    """Shared secret from Supabase Vault, cached briefly; '' when unavailable."""
    now = time.monotonic()
    if now < float(_vault_cache['expires']):
        return str(_vault_cache['value'])
    value = ''
    from apps.api import db
    if db.engine.dialect.name == 'postgresql':
        try:
            value = db.session.execute(
                text("SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = :name"),
                {'name': VAULT_SECRET_NAME},
            ).scalar() or ''
        except Exception as exc:  # vault missing or not readable
            db.session.rollback()
            current_app.logger.warning("Cron secret lookup in Vault failed: %s", type(exc).__name__)
    _vault_cache.update(value=value, expires=now + _VAULT_TTL_SECONDS)
    return value


def _expected_secret() -> str:
    configured = str(current_app.config.get('INTERNAL_CRON_SECRET') or '')
    return configured if configured else _vault_secret()


def _authorized() -> bool | None:
    """True/False for a configured secret; None when the endpoints are disabled."""
    expected = _expected_secret()
    if len(expected) < 32:
        return None
    supplied = request.headers.get('X-Cron-Secret', '')
    return hmac.compare_digest(supplied.encode('utf-8'), expected.encode('utf-8'))


@internal_bp.route('/notifications/run', methods=['POST'])
def run_notifications():
    """Deliver one batch of queued email/SMS notifications."""
    authorized = _authorized()
    if authorized is None:
        return jsonify({'error': 'Not available'}), 404
    if not authorized:
        return jsonify({'error': 'Unauthorized'}), 401

    from apps.api.utils.notification_delivery import process_batch

    try:
        processed = process_batch(max_items=MAX_ITEMS_PER_RUN)
    except Exception as exc:
        current_app.logger.exception("Scheduled notification run failed: %s", exc)
        return jsonify({'error': 'Notification run failed'}), 500
    return jsonify({'processed': processed}), 200


N8N_STATUSES = ('delivered', 'failed')


@internal_bp.route('/n8n/delivery-status', methods=['POST'])
@_limit('120 per minute')
def n8n_delivery_status():
    """n8n reports whether it delivered a resident email it was handed.

    Body: ``delivery_id``, ``status`` (delivered | failed), optional
    ``channel`` and ``error``. ``failed`` queues MunLink's built-in email once;
    a repeated callback changes nothing.
    """
    from apps.api.utils import n8n

    expected = n8n.callback_secret()
    if not expected:
        return jsonify({'error': 'Not available'}), 404
    supplied = request.headers.get('X-N8N-Callback-Secret', '')
    if not hmac.compare_digest(supplied.encode('utf-8'), expected.encode('utf-8')):
        return jsonify({'error': 'Unauthorized'}), 401

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({'error': 'Send a JSON object'}), 400
    delivery_id = str(data.get('delivery_id') or '').strip()
    status = str(data.get('status') or '').strip().lower()
    channel = str(data.get('channel') or '').strip()[:20] or None
    error = str(data.get('error') or '').strip() or None
    if not delivery_id or len(delivery_id) > 36:
        return jsonify({'error': 'delivery_id is required'}), 400
    if status not in N8N_STATUSES:
        return jsonify({'error': 'status must be delivered or failed'}), 400

    try:
        result = n8n.record_callback(delivery_id, status, channel=channel, error=error)
    except Exception as exc:
        from apps.api import db
        db.session.rollback()
        current_app.logger.exception("n8n delivery callback failed: %s", type(exc).__name__)
        return jsonify({'error': 'Could not record the delivery status'}), 500
    if result is None:
        return jsonify({'error': 'Unknown delivery_id'}), 404
    return jsonify(result), 200
