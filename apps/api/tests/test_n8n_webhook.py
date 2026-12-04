"""n8n add-on: hand-off with fallback on the notification outbox.

No test calls a real n8n: requests.post is replaced in every test that delivers.
"""
from __future__ import annotations

import hashlib
import hmac
import json
from datetime import timedelta

import pytest
import requests

from apps.api import db
from apps.api.app import create_app
from apps.api.config import Config
from apps.api.models.audit import AuditLog
from apps.api.models.document import DocumentRequest, DocumentType
from apps.api.models.municipality import Barangay, Municipality
from apps.api.models.notification import NotificationOutbox
from apps.api.models.province import Province
from apps.api.models.user import User
from apps.api.utils import n8n
from apps.api.utils.notification_delivery import MAX_ATTEMPTS_DEFAULT, process_batch
from apps.api.utils.notifications import (
    flush_pending_notifications,
    queue_document_request_created,
    queue_document_status_change,
)
from apps.api.utils.time import utc_now

WEBHOOK_SECRET = 'w' * 48
CALLBACK_SECRET = 'c' * 48
CALLBACK_URL = '/internal/n8n/delivery-status'


class N8nOffConfig(Config):
    SQLALCHEMY_DATABASE_URI = 'sqlite:///:memory:'
    SQLALCHEMY_ENGINE_OPTIONS = {}
    TESTING = True
    SECRET_KEY = 'test-secret-key'
    JWT_SECRET_KEY = 'test-secret'
    RATELIMIT_ENABLED = False
    WEB_URL = 'http://localhost:5173'
    N8N_WEBHOOK_ENABLED = False
    N8N_WEBHOOK_URL = ''
    N8N_WEBHOOK_SECRET = ''
    N8N_CALLBACK_SECRET = ''
    N8N_CALLBACK_TIMEOUT_MINUTES = 30


class N8nOnConfig(N8nOffConfig):
    N8N_WEBHOOK_ENABLED = True
    N8N_WEBHOOK_URL = 'http://localhost:5678/webhook/munlink-resident-updates'
    N8N_WEBHOOK_SECRET = WEBHOOK_SECRET
    N8N_CALLBACK_SECRET = CALLBACK_SECRET


class FakeResponse:
    def __init__(self, status_code: int):
        self.status_code = status_code


class FakeN8n:
    """Stands in for requests.post and records every call."""

    def __init__(self, status_code: int = 202, error: Exception | None = None):
        self.status_code = status_code
        self.error = error
        self.calls: list[dict] = []

    def __call__(self, url, data=None, headers=None, timeout=None, allow_redirects=True):
        self.calls.append({'url': url, 'data': data, 'headers': headers, 'timeout': timeout})
        if self.error is not None:
            raise self.error
        return FakeResponse(self.status_code)


def _make_app(config):
    app = create_app(config)
    with app.app_context():
        db.create_all()
        _seed()
    return app


def _seed():
    province = Province(id=6, name='Zambales', slug='zambales', psgc_code='037100000')
    muni = Municipality(id=112, name='Iba', slug='iba', province_id=6, psgc_code='037112000')
    brgy = Barangay(id=2001, name='Barangay Uno', slug='barangay-uno', municipality_id=112, psgc_code='037112001')
    resident = User(
        id=1,
        username='juan',
        email='juan@example.com',
        password_hash='test',
        first_name='Juan',
        last_name='Dela Cruz',
        role='resident',
        email_verified=True,
        admin_verified=True,
        municipality_id=112,
        barangay_id=2001,
        mobile_number='09171234567',
        notify_sms_enabled=True,
        is_active=True,
    )
    doc_type = DocumentType(
        id=1, name='Barangay Clearance', code='BRGY-CLR', authority_level='barangay',
        municipality_id=112, requirements=[], supports_physical=True, supports_digital=True, is_active=True,
    )
    req = DocumentRequest(
        id=10, request_number='MLZ-2026-0001', user_id=1, document_type_id=1, municipality_id=112,
        barangay_id=2001, delivery_method='digital', purpose='Employment', status='processing',
    )
    db.session.add_all([province, muni, brgy, resident, doc_type, req])
    db.session.commit()


@pytest.fixture
def app_off():
    return _make_app(N8nOffConfig)


@pytest.fixture
def app_on():
    return _make_app(N8nOnConfig)


def _rows(channel=None):
    q = NotificationOutbox.query
    if channel:
        q = q.filter_by(channel=channel)
    return q.order_by(NotificationOutbox.id).all()


def _queue_ready(old_status='processing'):
    user = db.session.get(User, 1)
    req = db.session.get(DocumentRequest, 10)
    queue_document_status_change(user, req, 'Barangay Clearance', 'ready', None, old_status=old_status)
    db.session.commit()
    return _rows('webhook')[-1]


def _due_now(item):
    item.next_attempt_at = utc_now() - timedelta(seconds=1)
    db.session.commit()


# -- Flag and queueing ---------------------------------------------------------------------

def test_flag_off_queues_the_built_in_email_and_no_webhook(app_off):
    with app_off.app_context():
        assert n8n.is_enabled() is False
        user, req = db.session.get(User, 1), db.session.get(DocumentRequest, 10)
        queue_document_request_created(user, req, 'Barangay Clearance')
        queue_document_status_change(user, req, 'Barangay Clearance', 'ready', None, old_status='processing')
        db.session.commit()
        assert [r.channel for r in _rows()] == ['email', 'sms', 'email', 'sms']
        assert all(r.delivery_id is None for r in _rows())


def test_flag_on_replaces_the_email_row_and_leaves_sms(app_on):
    with app_on.app_context():
        user, req = db.session.get(User, 1), db.session.get(DocumentRequest, 10)
        queue_document_request_created(user, req, 'Barangay Clearance')
        db.session.commit()
        rows = _rows()
        assert [r.channel for r in rows] == ['webhook', 'sms']
        webhook = rows[0]
        assert webhook.delivery_id and webhook.payload['webhook']['event_id'] == webhook.delivery_id
        assert webhook.payload['webhook']['event'] == 'document_request.created'
        assert webhook.payload['fallback_email']['subject'].startswith('MunLink: We received')


def test_short_secrets_keep_the_add_on_off():
    config = dict(N8N_WEBHOOK_ENABLED=True, N8N_WEBHOOK_URL='http://localhost:5678/webhook/x',
                  N8N_WEBHOOK_SECRET='short', N8N_CALLBACK_SECRET=CALLBACK_SECRET)
    assert n8n.is_enabled(config) is False
    config['N8N_WEBHOOK_SECRET'] = WEBHOOK_SECRET
    assert n8n.is_enabled(config) is True
    config['N8N_WEBHOOK_ENABLED'] = False
    assert n8n.is_enabled(config) is False


def test_email_opt_out_queues_nothing(app_on):
    with app_on.app_context():
        user = db.session.get(User, 1)
        user.notify_email_enabled = False
        db.session.commit()
        results = queue_document_status_change(user, db.session.get(DocumentRequest, 10), 'Barangay Clearance', 'ready')
        db.session.commit()
        assert _rows('webhook') == [] and _rows('email') == []
        assert results['queued'] == 1  # the SMS


def test_dedupe_stops_a_second_event(app_on):
    with app_on.app_context():
        _queue_ready()
        _queue_ready()
        assert len(_rows('webhook')) == 1


# -- Payload and signature --------------------------------------------------------------

def test_payload_has_exactly_the_allowed_fields(app_on, monkeypatch):
    fake = FakeN8n()
    monkeypatch.setattr(n8n.requests, 'post', fake)
    with app_on.app_context():
        _queue_ready()
        process_batch(channels=('webhook',))
        body = json.loads(fake.calls[0]['data'])

    assert set(body) == set(n8n.EVENT_KEYS)
    assert set(body['request']) == set(n8n.REQUEST_KEYS)
    assert set(body['resident']) == set(n8n.RESIDENT_KEYS)
    assert set(body['links']) == {'my_requests'}
    assert body['event'] == 'document_request.status_changed'
    assert body['municipality'] == 'Iba'
    assert body['request'] == {
        'reference_number': 'MLZ-2026-0001',
        'document_type': 'Barangay Clearance',
        'delivery_method': 'digital',
        'old_status': 'processing',
        'new_status': 'ready',
        'status_label': 'Released: download it now',
        'rejection_reason': None,
    }
    assert body['resident'] == {'first_name': 'Juan', 'email': 'juan@example.com'}
    assert body['links']['my_requests'] == 'http://localhost:5173/dashboard/requests'
    raw = fake.calls[0]['data'].decode('utf-8')
    for private in ('Dela Cruz', '09171234567', 'Employment', '"id"', 'user_id', 'password'):
        assert private not in raw


def test_rejection_reason_only_for_rejections(app_on, monkeypatch):
    fake = FakeN8n()
    monkeypatch.setattr(n8n.requests, 'post', fake)
    with app_on.app_context():
        user, req = db.session.get(User, 1), db.session.get(DocumentRequest, 10)
        queue_document_status_change(user, req, 'Barangay Clearance', 'processing', 'internal staff note', old_status='pending')
        queue_document_status_change(user, req, 'Barangay Clearance', 'rejected', 'Blurry ID photo', old_status='processing')
        db.session.commit()
        process_batch(channels=('webhook',))
    reasons = [json.loads(c['data'])['request']['rejection_reason'] for c in fake.calls]
    assert sorted(reasons, key=str) == sorted([None, 'Blurry ID photo'], key=str)


def test_signature_verifies_and_breaks_on_tampering(app_on, monkeypatch):
    fake = FakeN8n()
    monkeypatch.setattr(n8n.requests, 'post', fake)
    with app_on.app_context():
        item = _queue_ready()
        process_batch(channels=('webhook',))
        delivery_id = item.delivery_id
    call = fake.calls[0]
    headers, raw = call['headers'], call['data']
    assert headers['X-MunLink-Event'] == 'document_request.status_changed'
    assert headers['X-MunLink-Delivery-Id'] == delivery_id
    assert call['timeout'] == (3, 5)

    def expected(timestamp: str, body: bytes) -> str:
        digest = hmac.new(WEBHOOK_SECRET.encode(), timestamp.encode() + b'.' + body, hashlib.sha256).hexdigest()
        return 'sha256=' + digest

    timestamp = headers['X-MunLink-Timestamp']
    assert hmac.compare_digest(headers['X-MunLink-Signature'], expected(timestamp, raw))
    assert headers['X-MunLink-Signature'] != expected(str(int(timestamp) + 1), raw)
    assert headers['X-MunLink-Signature'] != expected(timestamp, raw.replace(b'Juan', b'Pedro'))


def test_status_label_matches_the_resident_site():
    assert n8n.status_label('ready', 'digital') == 'Released: download it now'
    assert n8n.status_label('ready', 'pickup') == 'Ready for pickup'
    assert n8n.status_label('completed', 'digital') == 'Released'
    assert n8n.status_label('picked_up', 'pickup') == 'Claimed'
    assert n8n.status_label('pending', 'pickup') == 'Received, waiting for review'
    assert n8n.status_label('rejected', 'digital') == 'Not approved'


# -- Delivery, retries and fallback ---------------------------------------------------------

def test_the_request_thread_never_calls_n8n(app_on, monkeypatch):
    fake = FakeN8n()
    monkeypatch.setattr(n8n.requests, 'post', fake)
    woken = []
    monkeypatch.setattr(n8n, 'wake_background_delivery', lambda: woken.append(True))
    with app_on.app_context():
        _queue_ready()
        flush_pending_notifications()
        assert fake.calls == []
        assert woken == [True]
        assert _rows('webhook')[0].status == 'pending'


def test_handed_off_row_waits_for_the_callback(app_on, monkeypatch):
    monkeypatch.setattr(n8n.requests, 'post', FakeN8n(202))
    with app_on.app_context():
        item = _queue_ready()
        process_batch(channels=('webhook',))
        db.session.refresh(item)
        assert item.status == 'sent' and item.attempts == 1
        assert item.next_attempt_at > utc_now() + timedelta(minutes=29)
        assert _rows('email') == []


def test_n8n_down_retries_then_sends_one_fallback_email(app_on, monkeypatch):
    fake = FakeN8n(error=requests.ConnectionError('refused'))
    monkeypatch.setattr(n8n.requests, 'post', fake)
    sent = []
    monkeypatch.setattr('apps.api.utils.notification_delivery._send_email', lambda *a: sent.append(a))
    with app_on.app_context():
        item = _queue_ready()
        process_batch(channels=('webhook',))
        db.session.refresh(item)
        assert item.status == 'pending' and item.attempts == 1
        assert item.next_attempt_at > utc_now() + timedelta(minutes=1)
        assert 'ConnectionError' in item.last_error
        for _ in range(MAX_ATTEMPTS_DEFAULT - 1):
            _due_now(item)
            process_batch(channels=('webhook',))
            db.session.refresh(item)
        assert item.status == 'failed' and item.attempts == MAX_ATTEMPTS_DEFAULT
        fallback = _rows('email')
        assert len(fallback) == 1 and fallback[0].dedupe_key.endswith(':ready:fallback')
        process_batch(channels=('webhook', 'email'))
    assert len(fake.calls) == MAX_ATTEMPTS_DEFAULT
    assert len(sent) == 1 and sent[0][0] == 'juan@example.com'


def test_non_2xx_answer_is_retried(app_on, monkeypatch):
    monkeypatch.setattr(n8n.requests, 'post', FakeN8n(500))
    with app_on.app_context():
        item = _queue_ready()
        process_batch(channels=('webhook',))
        db.session.refresh(item)
        assert item.status == 'pending' and item.last_error == 'n8n answered HTTP 500'


def test_no_callback_in_time_sends_one_fallback(app_on, monkeypatch):
    monkeypatch.setattr(n8n.requests, 'post', FakeN8n(202))
    with app_on.app_context():
        item = _queue_ready()
        process_batch(channels=('webhook',))
        _due_now(item)
        process_batch(channels=('webhook',))
        process_batch(channels=('webhook',))
        db.session.refresh(item)
        assert item.callback_status == 'timeout'
        assert len(_rows('email')) == 1


def test_switching_the_flag_off_falls_back_for_queued_rows(app_on, monkeypatch):
    fake = FakeN8n()
    monkeypatch.setattr(n8n.requests, 'post', fake)
    with app_on.app_context():
        item = _queue_ready()
        app_on.config['N8N_WEBHOOK_ENABLED'] = False
        process_batch(channels=('webhook',))
        db.session.refresh(item)
        assert item.status == 'skipped' and item.last_error == 'n8n_disabled'
        assert len(_rows('email')) == 1
    assert fake.calls == []


# -- Callback endpoint ---------------------------------------------------------------------

def _handed_off(app, monkeypatch) -> str:
    monkeypatch.setattr(n8n.requests, 'post', FakeN8n(202))
    with app.app_context():
        item = _queue_ready()
        process_batch(channels=('webhook',))
        return item.delivery_id


def _callback(client, body, secret=CALLBACK_SECRET):
    headers = {'X-N8N-Callback-Secret': secret} if secret is not None else {}
    return client.post(CALLBACK_URL, json=body, headers=headers)


def test_callback_is_404_when_not_configured(app_off):
    response = _callback(app_off.test_client(), {'delivery_id': 'x', 'status': 'delivered'})
    assert response.status_code == 404


def test_callback_rejects_missing_or_wrong_secret(app_on, monkeypatch):
    delivery_id = _handed_off(app_on, monkeypatch)
    client = app_on.test_client()
    body = {'delivery_id': delivery_id, 'status': 'delivered'}
    assert _callback(client, body, secret=None).status_code == 401
    assert _callback(client, body, secret='x' * 48).status_code == 401


def test_callback_validates_the_body(app_on, monkeypatch):
    delivery_id = _handed_off(app_on, monkeypatch)
    client = app_on.test_client()
    assert _callback(client, {'delivery_id': delivery_id, 'status': 'maybe'}).status_code == 400
    assert _callback(client, {'status': 'delivered'}).status_code == 400
    unknown = _callback(client, {'delivery_id': '00000000-0000-0000-0000-000000000000', 'status': 'delivered'})
    assert unknown.status_code == 404


def test_delivered_callback_records_without_fallback(app_on, monkeypatch):
    delivery_id = _handed_off(app_on, monkeypatch)
    client = app_on.test_client()
    response = _callback(client, {'delivery_id': delivery_id, 'status': 'delivered', 'channel': 'gmail'})
    assert response.status_code == 200 and response.get_json()['changed'] is True
    repeat = _callback(client, {'delivery_id': delivery_id, 'status': 'failed', 'error': 'late'})
    assert repeat.status_code == 200 and repeat.get_json() == {
        'delivery_id': delivery_id, 'status': 'delivered', 'changed': False,
    }
    with app_on.app_context():
        item = NotificationOutbox.query.filter_by(delivery_id=delivery_id).one()
        assert item.callback_status == 'delivered' and item.next_attempt_at is None
        assert _rows('email') == []
        audit = AuditLog.query.filter_by(action='n8n_delivery_status').all()
        assert len(audit) == 1 and audit[0].user_id is None and audit[0].actor_role == 'system'
        assert audit[0].municipality_id == 112
        process_batch(channels=('webhook',))  # past the deadline it still sends nothing
        assert _rows('email') == []


def test_failed_callback_sends_one_fallback(app_on, monkeypatch):
    delivery_id = _handed_off(app_on, monkeypatch)
    client = app_on.test_client()
    body = {'delivery_id': delivery_id, 'status': 'failed', 'error': 'Gmail quota exceeded'}
    assert _callback(client, body).status_code == 200
    assert _callback(client, body).get_json()['changed'] is False
    with app_on.app_context():
        item = NotificationOutbox.query.filter_by(delivery_id=delivery_id).one()
        assert item.callback_status == 'failed' and item.callback_error == 'Gmail quota exceeded'
        assert len(_rows('email')) == 1
