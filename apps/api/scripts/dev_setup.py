"""Prepare the local development database when the API starts with `python app.py`.

It only runs in development and only against a database on this computer (the
Docker database from compose.yaml), so it can never change production.

- empty database: create every table from the models and mark all migrations
  as applied (the migration history has no baseline, so it cannot build an
  empty database on its own)
- existing database: apply any pending migrations
- no locations yet: seed Zambales locations, document types and issue categories
- no accounts yet: create local test accounts, all with the password in
  DEV_ACCOUNT_PASSWORD (see env.example.txt)
"""
from __future__ import annotations

import os
from datetime import date
from pathlib import Path
from urllib.parse import urlparse

import bcrypt
from sqlalchemy import inspect

LOCAL_HOSTS = {'localhost', '127.0.0.1', '::1', 'db', 'host.docker.internal'}
MIGRATIONS_DIR = str(Path(__file__).resolve().parent.parent / 'migrations')
LOCATIONS_FIXTURE = Path(__file__).resolve().parent.parent / 'data' / 'locations' / 'locations_fixture.json'
DEFAULT_DEV_PASSWORD = 'MunlinkDev2026!'

# (username, email, first, last, role, scope) - scope: None, 'municipality' or 'barangay'
DEV_ACCOUNTS = (
    ('dev_superadmin', 'superadmin@munlink.test', 'Dev', 'Superadmin', 'superadmin', None),
    ('dev_province', 'province@munlink.test', 'Dev', 'Province', 'provincial_admin', None),
    ('dev_masinloc', 'masinloc.admin@munlink.test', 'Dev', 'Masinloc Admin', 'municipal_admin', 'municipality'),
    ('dev_barangay', 'barangay.admin@munlink.test', 'Dev', 'Barangay Admin', 'barangay_admin', 'barangay'),
    ('dev_resident1', 'juan@munlink.test', 'Juan', 'Dela Cruz', 'resident', 'resident'),
    ('dev_resident2', 'maria@munlink.test', 'Maria', 'Santos', 'resident', 'resident'),
)


def is_local_database(url: str) -> bool:
    if not url or url.startswith('sqlite'):
        return False
    return (urlparse(url).hostname or '') in LOCAL_HOSTS


def prepare_local_database(app) -> None:
    url = app.config.get('SQLALCHEMY_DATABASE_URI', '')
    if app.config.get('FLASK_ENV') == 'production' or not is_local_database(url):
        return

    from flask_migrate import stamp, upgrade
    from apps.api import db

    with app.app_context():
        if 'users' not in inspect(db.engine).get_table_names():
            app.logger.info('Local database is empty: creating tables from the models')
            db.create_all()
            stamp(directory=MIGRATIONS_DIR, revision='heads')
        else:
            upgrade(directory=MIGRATIONS_DIR, revision='heads')

        _seed_reference_data(app)
        _seed_dev_accounts(app)


def _seed_locations() -> None:
    """Load provinces, municipalities and barangays with production's IDs.

    The scope guards and both frontends refer to locations by ID (Zambales is
    6, Masinloc 113, barangays via barangay_ids.json), so a local database
    must use the same IDs. The fixture is an export of those public reference
    tables.
    """
    import json

    from sqlalchemy import text

    from apps.api import db
    from apps.api.models.municipality import Barangay, Municipality
    from apps.api.models.province import Province

    fixture = json.loads(LOCATIONS_FIXTURE.read_text(encoding='utf-8'))
    for model, key in ((Province, 'provinces'), (Municipality, 'municipalities'), (Barangay, 'barangays')):
        db.session.bulk_insert_mappings(model, fixture[key])
        db.session.flush()
        table = model.__tablename__
        db.session.execute(text(
            f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), (SELECT MAX(id) FROM {table}))"
        ))
    db.session.commit()


def _seed_reference_data(app) -> None:
    from apps.api.models.province import Province

    if Province.query.count() > 0:
        return
    app.logger.info('Seeding locations and document types (first run only)')
    from apps.api.scripts.seed_data import seed_document_types, seed_issue_categories
    from apps.api.scripts.seed_lgu_document_types import seed_lgu_document_types

    _seed_locations()
    seed_document_types()
    seed_issue_categories()
    seed_lgu_document_types()


def _seed_dev_accounts(app) -> None:
    from apps.api import db
    from apps.api.models.municipality import Barangay, Municipality
    from apps.api.models.user import User
    from apps.api.utils.time import utc_now

    if User.query.count() > 0:
        return
    masinloc = Municipality.query.filter_by(slug='masinloc').first()
    if masinloc is None:
        return
    barangay = Barangay.query.filter_by(municipality_id=masinloc.id).order_by(Barangay.name).first()

    password = os.getenv('DEV_ACCOUNT_PASSWORD') or DEFAULT_DEV_PASSWORD
    password_hash = bcrypt.hashpw(password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')
    now = utc_now()
    for username, email, first, last, role, scope in DEV_ACCOUNTS:
        user = User(
            username=username,
            email=email,
            password_hash=password_hash,
            first_name=first,
            last_name=last,
            role=role,
            email_verified=True,
            email_verified_at=now,
            admin_verified=True,
            admin_verified_at=now,
            is_active=True,
            created_via='setup_script',
            permissions=['*'] if role == 'superadmin' else [],
        )
        if scope == 'resident':
            # Adults, so marketplace and program age checks pass.
            user.date_of_birth = date(1990, 1, 1)
            user.municipality_id = masinloc.id
            user.barangay_id = barangay.id if barangay else None
        elif scope == 'municipality':
            user.admin_municipality_id = masinloc.id
        elif scope == 'barangay' and barangay:
            user.admin_municipality_id = masinloc.id
            user.admin_barangay_id = barangay.id
        db.session.add(user)
    db.session.commit()
    app.logger.info('Created local test accounts (*@munlink.test, password from DEV_ACCOUNT_PASSWORD)')
