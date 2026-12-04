"""Email goes through Brevo's API; without a key, debug and tests only log it.

No test calls Brevo: requests.post is replaced wherever a key is set.
"""
from __future__ import annotations

import base64

import pytest
import requests

from apps.api.app import create_app
from apps.api.config import Config
from apps.api.utils import email_sender


class BaseConfig(Config):
    SQLALCHEMY_DATABASE_URI = 'sqlite:///:memory:'
    SQLALCHEMY_ENGINE_OPTIONS = {}
    SECRET_KEY = 'test-secret-key'
    JWT_SECRET_KEY = 'test-secret'
    RATELIMIT_ENABLED = False
    FROM_EMAIL = 'noreply@example.com'
    FROM_NAME = 'MunLink Zambales'


class KeyConfig(BaseConfig):
    TESTING = True
    BREVO_API_KEY = 'xkeysib-test'


class LocalConfig(BaseConfig):
    TESTING = True
    BREVO_API_KEY = ''


class ProductionConfig(BaseConfig):
    TESTING = False
    DEBUG = False
    BREVO_API_KEY = ''


class FakeResponse:
    def __init__(self, status_code, text='{"messageId":"<1@brevo>"}'):
        self.status_code = status_code
        self.text = text


class Calls(list):
    response = None


@pytest.fixture
def capture(monkeypatch):
    calls = Calls()
    calls.response = FakeResponse(201)

    def fake_post(url, headers=None, json=None, timeout=None):
        calls.append({'url': url, 'headers': headers, 'json': json, 'timeout': timeout})
        return calls.response

    monkeypatch.setattr(email_sender.requests, 'post', fake_post)
    return calls


def test_sends_through_brevo_with_text_html_and_pdf(capture):
    app = create_app(KeyConfig)
    with app.app_context():
        email_sender._send_email('juan@example.com', 'Hello', 'Plain body', b'%PDF-1', 'REQ-1.pdf', html_content='<p>Hi</p>')

    assert len(capture) == 1
    call = capture[0]
    assert call['url'] == 'https://api.brevo.com/v3/smtp/email'
    assert call['headers']['api-key'] == 'xkeysib-test'
    assert call['json'] == {
        'sender': {'email': 'noreply@example.com', 'name': 'MunLink Zambales'},
        'to': [{'email': 'juan@example.com'}],
        'subject': 'Hello',
        'textContent': 'Plain body',
        'htmlContent': '<p>Hi</p>',
        'attachment': [{'content': base64.b64encode(b'%PDF-1').decode('ascii'), 'name': 'REQ-1.pdf'}],
    }


def test_brevo_error_raises_so_the_outbox_retries(capture):
    capture.response = FakeResponse(401, '{"code":"unauthorized"}')
    app = create_app(KeyConfig)
    with app.app_context(), pytest.raises(RuntimeError, match='Brevo API error: 401'):
        email_sender._send_email('juan@example.com', 'Hello', 'Body')


def test_network_error_raises(monkeypatch):
    def boom(*args, **kwargs):
        raise requests.exceptions.ConnectionError('down')

    monkeypatch.setattr(email_sender.requests, 'post', boom)
    app = create_app(KeyConfig)
    with app.app_context(), pytest.raises(RuntimeError, match='Brevo API request failed'):
        email_sender._send_email('juan@example.com', 'Hello', 'Body')


def test_without_key_local_mode_logs_and_sends_nothing(capture):
    app = create_app(LocalConfig)
    with app.app_context():
        email_sender._send_email('juan@example.com', 'Hello', 'Body')
    assert capture == []


def test_without_key_production_fails_loudly(capture):
    app = create_app(ProductionConfig)
    with app.app_context(), pytest.raises(RuntimeError, match='No email provider configured'):
        email_sender._send_email('juan@example.com', 'Hello', 'Body')
    assert capture == []
