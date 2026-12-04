"""Marketplace rules: privacy of listings, request queue, lending terms, photos."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from io import BytesIO

import pytest
from flask_jwt_extended import create_access_token
from PIL import Image

from apps.api import db
from apps.api.app import create_app
from apps.api.config import Config
from apps.api.models.marketplace import Item, Transaction
from apps.api.models.municipality import Barangay, Municipality
from apps.api.models.province import Province
from apps.api.models.user import User


class MarketConfig(Config):
    SQLALCHEMY_DATABASE_URI = 'sqlite:///:memory:'
    SQLALCHEMY_ENGINE_OPTIONS = {}
    TESTING = True
    DEBUG = False
    FLASK_ENV = 'testing'
    SECRET_KEY = 'test-secret-key'
    JWT_SECRET_KEY = 'test-secret'
    RATELIMIT_ENABLED = False
    JWT_COOKIE_SECURE = False
    JWT_COOKIE_DOMAIN = None
    JWT_COOKIE_CSRF_PROTECT = False
    SUPABASE_URL = ''
    SUPABASE_SERVICE_KEY = ''
    SUPABASE_KEY = ''


@pytest.fixture(autouse=True)
def hermetic_env(monkeypatch):
    for name in ('SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'SUPABASE_KEY', 'FORCE_SUPABASE_STORAGE', 'FLASK_ENV', 'DATABASE_URL'):
        monkeypatch.delenv(name, raising=False)


def _jpeg() -> bytes:
    buffer = BytesIO()
    Image.new('RGB', (4, 4), (10, 20, 30)).save(buffer, format='JPEG')
    return buffer.getvalue()


@pytest.fixture
def market(tmp_path):
    app = create_app(MarketConfig)
    app.config['UPLOAD_FOLDER'] = str(tmp_path / 'uploads')
    ids = {}
    with app.app_context():
        db.create_all()
        db.session.add(Province(id=6, name='Zambales', slug='zambales', psgc_code='037100000'))
        db.session.add(Municipality(id=112, name='Iba', slug='iba', province_id=6, psgc_code='037112000'))
        db.session.add(Barangay(id=5001, name='Zone 1', slug='zone-1', municipality_id=112, psgc_code='037112001'))
        for key in ('seller', 'buyer_a', 'buyer_b', 'stranger'):
            user = User(
                username=key, email=f'{key}@example.test', password_hash='x', first_name=key.title(), last_name='Resident',
                role='resident', municipality_id=112, barangay_id=5001, email_verified=True, admin_verified=True,
                date_of_birth=datetime(1990, 1, 1).date(),
            )
            db.session.add(user)
            db.session.flush()
            ids[key] = user.id
        item = Item(user_id=ids['seller'], title='Electric fan', description='Works', category='Electronics', condition='good',
                    transaction_type='sell', price=500, municipality_id=112, barangay_id=5001, status='available', images=[])
        db.session.add(item)
        db.session.commit()
        ids['item'] = item.id
    return app, ids


def _auth(app, user_id):
    with app.app_context():
        return {'Authorization': f'Bearer {create_access_token(identity=str(user_id), additional_claims={"role": "resident"})}'}


def test_public_listing_hides_seller_contact_details(market):
    app, ids = market
    client = app.test_client()
    body = client.get('/api/marketplace/items', query_string={'municipality_id': 112}).get_json()
    seller = body['items'][0]['user']
    assert seller['first_name'] == 'Seller'
    for private in ('email', 'date_of_birth', 'mobile_number', 'last_login', 'role'):
        assert private not in seller
    assert 'email' not in body['items'][0]['seller']


def test_owner_cannot_request_own_item(market):
    app, ids = market
    resp = app.test_client().post('/api/marketplace/transactions', json={'item_id': ids['item']}, headers=_auth(app, ids['seller']))
    assert resp.status_code == 400


def test_several_residents_can_ask_and_the_first_confirmed_wins(market):
    app, ids = market
    client = app.test_client()
    tx_a = client.post('/api/marketplace/transactions', json={'item_id': ids['item']}, headers=_auth(app, ids['buyer_a'])).get_json()['transaction']['id']
    tx_b = client.post('/api/marketplace/transactions', json={'item_id': ids['item']}, headers=_auth(app, ids['buyer_b'])).get_json()['transaction']['id']
    again = client.post('/api/marketplace/transactions', json={'item_id': ids['item']}, headers=_auth(app, ids['buyer_a']))
    assert again.status_code == 400

    when = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
    for tx in (tx_a, tx_b):
        resp = client.post(f'/api/marketplace/transactions/{tx}/propose', json={'pickup_at': when, 'pickup_location': 'Plaza'}, headers=_auth(app, ids['seller']))
        assert resp.status_code == 200

    assert client.post(f'/api/marketplace/transactions/{tx_a}/confirm', headers=_auth(app, ids['buyer_a'])).status_code == 200
    with app.app_context():
        assert db.session.get(Transaction, tx_b).status == 'rejected'
        assert db.session.get(Item, ids['item']).status == 'reserved'
    late = client.post(f'/api/marketplace/transactions/{tx_b}/confirm', headers=_auth(app, ids['buyer_b']))
    assert late.status_code == 400


def test_only_the_two_parties_can_complete(market):
    app, ids = market
    with app.app_context():
        tx = Transaction(item_id=ids['item'], buyer_id=ids['buyer_a'], seller_id=ids['seller'], transaction_type='sell', status='received')
        db.session.add(tx)
        db.session.commit()
        tx_id = tx.id
    client = app.test_client()
    assert client.post(f'/api/marketplace/transactions/{tx_id}/complete', headers=_auth(app, ids['stranger'])).status_code == 403
    assert client.post(f'/api/marketplace/transactions/{tx_id}/complete', headers=_auth(app, ids['buyer_a'])).status_code == 200


def test_lending_needs_a_period_and_sets_a_due_date(market):
    app, ids = market
    client = app.test_client()
    base = {'title': 'Ladder', 'description': '6 ft', 'category': 'Home & Garden', 'condition': 'good', 'transaction_type': 'lend'}
    assert client.post('/api/marketplace/items', json=base, headers=_auth(app, ids['seller'])).status_code == 400
    created = client.post('/api/marketplace/items', json={**base, 'lend_duration_days': 3}, headers=_auth(app, ids['seller']))
    assert created.status_code == 201
    item_id = created.get_json()['item']['id']
    with app.app_context():
        tx = Transaction(item_id=item_id, buyer_id=ids['buyer_a'], seller_id=ids['seller'], transaction_type='lend', status='accepted')
        db.session.add(tx)
        db.session.commit()
        tx_id = tx.id
    assert client.post(f'/api/marketplace/transactions/{tx_id}/handover-seller', headers=_auth(app, ids['seller'])).status_code == 200
    with app.app_context():
        tx = db.session.get(Transaction, tx_id)
        assert tx.borrow_end_date - tx.borrow_start_date == timedelta(days=3)


def test_every_uploaded_photo_is_kept_and_owner_cannot_inject_paths(market):
    app, ids = market
    client = app.test_client()
    headers = _auth(app, ids['seller'])
    for name in ('one.jpg', 'two.jpg'):
        resp = client.post(f'/api/marketplace/items/{ids["item"]}/upload', data={'file': (BytesIO(_jpeg()), name)},
                           headers=headers, content_type='multipart/form-data')
        assert resp.status_code == 200, resp.get_json()
    with app.app_context():
        images = db.session.get(Item, ids['item']).images
    assert len(images) == 2

    resp = client.put(f'/api/marketplace/items/{ids["item"]}', json={
        'images': [images[1], 'verification/residents/iba/user_1/valid_id_front/x.png', images[0]],
        'status': 'completed',
    }, headers=headers)
    assert resp.status_code == 200
    with app.app_context():
        item = db.session.get(Item, ids['item'])
        assert item.images == [images[1], images[0]]
        assert item.status == 'available'
