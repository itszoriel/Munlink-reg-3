"""Optional n8n add-on: hand resident email updates to an n8n workflow.

How it fits the notification outbox (apps/api/utils/notifications.py):

* With the add-on on, a document request event queues one ``webhook`` row
  instead of the built-in ``email`` row. The row stores the event to send and
  the built-in email ("fallback email"), which is never sent to n8n.
* A background thread (never the resident's or staff member's request) posts
  the event to n8n, signed with HMAC-SHA256, through the usual outbox retries.
* n8n calls ``POST /internal/n8n/delivery-status`` when it is done.
* The fallback email is queued exactly once when n8n can't be reached after
  the last retry, reports ``failed``, or never reports back in time.

Privacy (Data Privacy Act of 2012): the event carries only the fields listed in
``EVENT_KEYS``; the resident's first name and email are added at send time.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import threading
import time
import uuid
from datetime import timedelta
from typing import Any, Callable, Dict, Optional, Tuple

import requests
from flask import current_app

from apps.api import db
from apps.api.models.notification import NotificationOutbox
from apps.api.models.user import User
from apps.api.utils.time import utc_now

MIN_SECRET_LENGTH = 32
CONNECT_TIMEOUT_SECONDS = 3
READ_TIMEOUT_SECONDS = 5
POLL_SECONDS = 30
BATCH_SIZE = 25

EVENT_KEYS = ('event', 'event_id', 'occurred_at', 'municipality', 'request', 'resident', 'links')
REQUEST_KEYS = (
    'reference_number', 'document_type', 'delivery_method',
    'old_status', 'new_status', 'status_label', 'rejection_reason',
)
RESIDENT_KEYS = ('first_name', 'email')
REJECTED_STATUSES = {'rejected', 'barangay_rejected'}

# Same wording residents see on the site (apps/web/src/lib/requestStatus.ts,
# English). Keep the two in step: the AI must never decide what a status means.
_STATUS = {
    'pending': ('received', 'Received, waiting for review'),
    'barangay_processing': ('processing', 'Being processed at the barangay hall'),
    'barangay_approved': ('processing', 'Approved by the barangay, sent to the municipal hall'),
    'approved': ('processing', 'Approved, being prepared'),
    'processing': ('processing', 'Being processed'),
    'in_progress': ('processing', 'Being processed'),
    'ready': ('ready', 'Ready'),
    'ready_for_pickup': ('ready', 'Ready for pickup'),
    'completed': ('released', 'Released'),
    'picked_up': ('released', 'Picked up'),
    'closed': ('released', 'Closed'),
    'rejected': ('stopped', 'Not approved'),
    'barangay_rejected': ('stopped', 'Not approved by the barangay'),
    'cancelled': ('stopped', 'Cancelled'),
}


# -- Configuration -------------------------------------------------------------

def is_enabled(config=None) -> bool:
    """True only when the flag is on, the URL is set and both secrets are long enough."""
    cfg = config if config is not None else current_app.config
    url = str(cfg.get('N8N_WEBHOOK_URL') or '').strip()
    return (
        bool(cfg.get('N8N_WEBHOOK_ENABLED'))
        and url.startswith(('http://', 'https://'))
        and len(str(cfg.get('N8N_WEBHOOK_SECRET') or '')) >= MIN_SECRET_LENGTH
        and len(str(cfg.get('N8N_CALLBACK_SECRET') or '')) >= MIN_SECRET_LENGTH
    )


def callback_secret() -> str:
    """The callback secret, or '' when it is missing or too short."""
    secret = str(current_app.config.get('N8N_CALLBACK_SECRET') or '')
    return secret if len(secret) >= MIN_SECRET_LENGTH else ''


# -- Building the event ------------------------------------------------------------

def status_label(status: Optional[str], delivery_method: Optional[str]) -> str:
    """Resident-facing label, worded for pickup or a digital copy."""
    key = (status or 'pending').lower()
    stage, label = _STATUS.get(key, ('received', key.replace('_', ' ').capitalize()))
    digital = (delivery_method or '').lower() == 'digital'
    if stage == 'ready':
        return 'Released: download it now' if digital else 'Ready for pickup'
    if stage == 'released':
        return 'Released' if digital else 'Claimed'
    return label


def new_delivery_id() -> str:
    return str(uuid.uuid4())


def _iso_now() -> str:
    return utc_now().replace(microsecond=0).isoformat() + 'Z'


def _municipality_name(req) -> Optional[str]:
    municipality = getattr(req, 'municipality', None)
    return getattr(municipality, 'name', None)


def build_document_event(
    event: str,
    req,
    doc_name: str,
    old_status: Optional[str],
    new_status: Optional[str],
    reason: Optional[str],
    delivery_id: str,
) -> Dict[str, Any]:
    """The stored part of a document request event (resident details are added at send time)."""
    new_status = (new_status or 'pending').lower()
    delivery_method = 'digital' if (getattr(req, 'delivery_method', '') or '').lower() == 'digital' else 'pickup'
    web_url = (current_app.config.get('WEB_URL') or '').rstrip('/') or 'http://localhost:5173'
    return {
        'event': event,
        'event_id': delivery_id,
        'occurred_at': _iso_now(),
        'municipality': _municipality_name(req),
        'request': {
            'reference_number': getattr(req, 'request_number', None),
            'document_type': doc_name,
            'delivery_method': delivery_method,
            'old_status': (old_status or '').lower() or None,
            'new_status': new_status,
            'status_label': status_label(new_status, delivery_method),
            'rejection_reason': (reason or None) if new_status in REJECTED_STATUSES else None,
        },
        'links': {'my_requests': f"{web_url}/dashboard/requests"},
    }


def event_body(item: NotificationOutbox, user: User) -> Dict[str, Any]:
    """The exact JSON object sent to n8n, keys in EVENT_KEYS order."""
    stored = dict((item.payload or {}).get('webhook') or {})
    stored['resident'] = {
        'first_name': (getattr(user, 'first_name', None) or 'Resident').strip(),
        'email': getattr(user, 'email', None),
    }
    return {key: stored.get(key) for key in EVENT_KEYS}


# -- Signing and sending --------------------------------------------------------------

def sign(secret: str, timestamp: str, raw_body: bytes) -> str:
    """``sha256=`` + hex HMAC-SHA256 over ``timestamp + "." + raw_body``."""
    message = timestamp.encode('utf-8') + b'.' + raw_body
    return 'sha256=' + hmac.new(secret.encode('utf-8'), message, hashlib.sha256).hexdigest()


def post_event(item: NotificationOutbox, user: User) -> Tuple[bool, Optional[str]]:
    """POST one signed event. Returns (handed_off, error). Never raises for HTTP problems."""
    body = event_body(item, user)
    raw = json.dumps(body, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    timestamp = str(int(time.time()))
    headers = {
        'Content-Type': 'application/json',
        'User-Agent': 'MunLink-Webhook/1.0',
        'X-MunLink-Event': str(body.get('event') or ''),
        'X-MunLink-Delivery-Id': str(item.delivery_id or ''),
        'X-MunLink-Timestamp': timestamp,
        'X-MunLink-Signature': sign(current_app.config['N8N_WEBHOOK_SECRET'], timestamp, raw),
    }
    try:
        response = requests.post(
            current_app.config['N8N_WEBHOOK_URL'],
            data=raw,
            headers=headers,
            timeout=(CONNECT_TIMEOUT_SECONDS, READ_TIMEOUT_SECONDS),
            allow_redirects=False,
        )
    except requests.RequestException as exc:
        return False, f"n8n unreachable ({type(exc).__name__})"
    if 200 <= response.status_code < 300:
        return True, None
    return False, f"n8n answered HTTP {response.status_code}"


def mark_handed_off(item: NotificationOutbox) -> None:
    """n8n accepted the event: wait for its callback until the deadline."""
    timeout = int(current_app.config.get('N8N_CALLBACK_TIMEOUT_MINUTES') or 30)
    item.status = 'sent'
    item.attempts = (item.attempts or 0) + 1
    item.last_error = None
    item.next_attempt_at = utc_now() + timedelta(minutes=max(timeout, 1))


# -- Fallback email ---------------------------------------------------------------------

def queue_fallback_email(item: NotificationOutbox, user: Optional[User] = None) -> str:
    """Queue the built-in email stored on a webhook row. Its dedupe key makes it happen once."""
    from apps.api.utils.notifications import queue_notification_for_user

    fallback = dict((item.payload or {}).get('fallback_email') or {})
    if not fallback.get('subject') or not fallback.get('body'):
        return 'skipped_no_fallback'
    user = user or db.session.get(User, item.resident_id)
    return queue_notification_for_user(
        user,
        'email',
        item.event_type,
        item.entity_id,
        {'subject': fallback['subject'], 'body': fallback['body']},
        dedupe_extra=fallback.get('dedupe_extra') or 'fallback',
    )


def queue_timed_out_fallbacks(limit: int = 100) -> int:
    """Send the built-in email for hand-offs n8n never reported on in time."""
    rows = NotificationOutbox.query.filter(
        NotificationOutbox.channel == 'webhook',
        NotificationOutbox.status == 'sent',
        NotificationOutbox.callback_status.is_(None),
        NotificationOutbox.next_attempt_at.isnot(None),
        NotificationOutbox.next_attempt_at <= utc_now(),
    ).limit(limit).all()
    for item in rows:
        item.callback_status = 'timeout'
        item.next_attempt_at = None
        queue_fallback_email(item)
    if rows:
        db.session.commit()
    return len(rows)


# -- Callback from n8n --------------------------------------------------------------------

def record_callback(
    delivery_id: str,
    status: str,
    channel: Optional[str] = None,
    error: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Record n8n's delivery result. None for an unknown id; repeats change nothing."""
    from apps.api.models.document import DocumentRequest
    from apps.api.utils.audit import log_action

    item = NotificationOutbox.query.filter_by(delivery_id=delivery_id, channel='webhook').first()
    if not item:
        return None
    if item.callback_status in ('delivered', 'failed'):
        return {'delivery_id': delivery_id, 'status': item.callback_status, 'changed': False}

    previous = item.callback_status
    item.callback_status = status
    item.callback_at = utc_now()
    item.callback_error = ((error or '')[:500] or None) if status == 'failed' else None
    if item.status == 'sent':
        item.next_attempt_at = None  # stop the callback deadline
    if status == 'failed':
        queue_fallback_email(item)

    req = db.session.get(DocumentRequest, item.entity_id) if item.entity_id else None
    if req is not None and getattr(req, 'municipality_id', None):
        log_action(
            user_id=None,
            municipality_id=req.municipality_id,
            entity_type='notification_outbox',
            entity_id=item.id,
            action='n8n_delivery_status',
            actor_role='system',
            old_values={'callback_status': previous},
            new_values={'callback_status': status, 'channel': channel, 'delivery_id': delivery_id},
            notes=(error or '')[:240] or None,
        )
    db.session.commit()
    wake_background_delivery()
    return {'delivery_id': delivery_id, 'status': status, 'changed': True}


# -- Background delivery (never in a request thread) -----------------------------------------

_wake = threading.Event()
_start_lock = threading.Lock()
_thread: Optional[threading.Thread] = None


def wake_background_delivery() -> None:
    """Ask the background thread to run now (no-op when it isn't running)."""
    _wake.set()


def _run(app, process_batch: Callable[..., int]) -> None:
    while True:
        with app.app_context():
            try:
                process_batch(max_items=BATCH_SIZE, channels=('webhook', 'email'))
            except Exception:
                db.session.rollback()
                app.logger.exception("n8n background delivery failed; retrying on the next pass")
        _wake.wait(timeout=POLL_SECONDS)
        _wake.clear()


def ensure_background_delivery(app) -> None:
    """Start the delivery thread once per process."""
    global _thread
    if _thread is not None and _thread.is_alive():
        return
    with _start_lock:
        if _thread is not None and _thread.is_alive():
            return
        from apps.api.utils.notification_delivery import process_batch

        _thread = threading.Thread(target=_run, args=(app, process_batch), name='n8n-delivery', daemon=True)
        _thread.start()
        app.logger.info("n8n add-on on: background delivery started (every %ss and on demand)", POLL_SECONDS)


def init_app(app) -> None:
    """Start background delivery with the first request when the add-on is on.

    Starting on a request (not at import) keeps CLI commands and the debug
    reloader's watcher process from running a delivery thread. Locally this
    replaces pg_cron: retries, fallbacks and callback timeouts all run here,
    with only ``python app.py`` running.
    """
    if app.config.get('TESTING') or not is_enabled(app.config):
        return

    @app.before_request
    def _start_n8n_delivery():
        ensure_background_delivery(app)
