#!/usr/bin/env python3
"""
Move files that only exist on this computer into Supabase Storage.

Until November 2026 the API saved development uploads to the local uploads
folder even when DATABASE_URL pointed at the shared Supabase database. Those
records point at files that only the uploader's computer has, so everyone else
sees a broken image. This script uploads each such file to Supabase and fixes
the reference:

- public media (profile photos, announcement, marketplace, program and issue
  images) go to the public bucket and the reference becomes the public URL;
- sensitive files (IDs, selfies, request files, proofs) go to the private
  bucket under the same path, so their reference does not change.

It reads DATABASE_URL, SUPABASE_URL and SUPABASE_SERVICE_KEY from the root
.env and is a dry run unless --apply is given:

    cd apps/api
    python scripts/upload_local_media.py            # report only
    python scripts/upload_local_media.py --apply    # upload and rewrite
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[3]
API_DIR = PROJECT_ROOT / 'apps' / 'api'
for entry in (str(PROJECT_ROOT), str(API_DIR)):
    if entry not in sys.path:
        sys.path.insert(0, entry)

from sqlalchemy import text  # noqa: E402

from apps.api.scripts.migrate_private_storage import REFERENCE_COLUMNS as PRIVATE_COLUMNS  # noqa: E402

PUBLIC_COLUMNS = (
    ('users', 'profile_picture', 'text'),
    ('announcements', 'images', 'json'),
    ('items', 'images', 'json'),
    ('benefit_programs', 'image_path', 'text'),
    ('issues', 'attachments', 'json'),
)


def _local_refs(value, kind):
    """Yield (ref, setter) pairs for local-path references in one cell value."""
    if kind == 'text':
        return [value] if isinstance(value, str) and value and not value.startswith(('http://', 'https://')) else []
    items = value
    if isinstance(value, str):
        try:
            items = json.loads(value)
        except ValueError:
            return []
    refs = []
    for item in items or []:
        ref = item if isinstance(item, str) else (item or {}).get('path') if isinstance(item, dict) else None
        if ref and not str(ref).startswith(('http://', 'https://')):
            refs.append(ref)
    return refs


def _replace_in_json(value, mapping):
    items = json.loads(value) if isinstance(value, str) else value
    out = []
    for item in items or []:
        if isinstance(item, str):
            out.append(mapping.get(item, item))
        elif isinstance(item, dict) and item.get('path') in mapping:
            out.append({**item, 'path': mapping[item['path']]})
        else:
            out.append(item)
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--apply', action='store_true', help='upload files and rewrite references')
    args = parser.parse_args()

    from apps.api.app import create_app
    from apps.api import db
    from apps.api.utils import supabase_storage as storage

    app = create_app()
    with app.app_context():
        if not storage.is_supabase_configured():
            print('SUPABASE_URL / SUPABASE_SERVICE_KEY are not set.')
            return 1
        upload_root = Path(app.config['UPLOAD_FOLDER']).resolve()
        print(f'Uploads folder: {upload_root}')
        print('Mode: APPLY' if args.apply else 'Mode: dry run (add --apply to change anything)')

        missing = uploaded = rewritten = 0
        for table, column, kind in PUBLIC_COLUMNS + tuple(PRIVATE_COLUMNS):
            is_public = (table, column, kind) in PUBLIC_COLUMNS
            try:
                rows = db.session.execute(text(f'SELECT id, {column} FROM {table} WHERE {column} IS NOT NULL')).fetchall()
            except Exception as exc:  # table missing in this database
                db.session.rollback()
                print(f'  skip {table}.{column}: {str(exc).splitlines()[0]}')
                continue
            for row_id, value in rows:
                mapping = {}
                for ref in _local_refs(value, kind):
                    rel = str(ref).replace('\\', '/').lstrip('/')
                    rel = rel.split('/uploads/', 1)[-1]
                    rel = rel[len('uploads/'):] if rel.startswith('uploads/') else rel
                    source = (upload_root / rel).resolve()
                    if upload_root not in source.parents or not source.is_file():
                        missing += 1
                        print(f'  MISSING  {table}.{column} id={row_id}: {ref}')
                        continue
                    target = storage.get_public_url(rel) if is_public else rel
                    print(f'  {"public " if is_public else "private"}  {table}.{column} id={row_id}: {rel}')
                    if args.apply:
                        with open(source, 'rb') as handle:
                            storage.upload_file_to_path(handle, rel, max_size_mb=25, upsert=True)
                        uploaded += 1
                    if is_public:
                        mapping[ref] = target
                if args.apply and mapping:
                    new_value = mapping[value] if kind == 'text' else json.dumps(_replace_in_json(value, mapping))
                    db.session.execute(
                        text(f'UPDATE {table} SET {column} = :v WHERE id = :id'),
                        {'v': new_value, 'id': row_id},
                    )
                    rewritten += 1
        if args.apply:
            db.session.commit()
        print(f'\nUploaded {uploaded} file(s), rewrote {rewritten} row(s), {missing} file(s) not found on this computer.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
