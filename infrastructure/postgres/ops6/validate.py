"""Offline ops-6 draft validation. Never connects or emits executable grants."""
import argparse
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent


def validate(policy, manifest):
    if policy['version'] != 1 or manifest['version'] != 1:
        raise ValueError('VERSION')
    expected = {'auth', 'user', 'marketplace', 'contract', 'notification', 'payment',
                'operations', 'reviews', 'dispute', 'chat', 'learning', 'crew-dispatch', 'ml-service'}
    if set(policy['services']) != expected:
        raise ValueError('SERVICE_INVENTORY')
    roles = set()
    for name, item in policy['services'].items():
        role = item['runtime_role']
        wanted = 'gigzlk_learning_read_runtime' if name == 'learning' else 'ops6_' + name.replace('-', '_') + '_runtime'
        if role != wanted or role in roles or item['memberships']:
            raise ValueError('ROLE_BOUNDARY')
        roles.add(role)
        if item['attributes'] != dict.fromkeys(['superuser', 'createdb', 'createrole', 'replication', 'bypassrls'], False):
            raise ValueError('ROLE_ATTRIBUTES')
        # This foundation approves NO grants. A later reviewed packet must implement
        # column, function, sequence, PUBLIC and inherited-ACL verification together.
        if item['privileges'] or item['approved'] is not False:
            raise ValueError('UNREVIEWED_GRANTS')
        database = 'OPEN_ML_DATABASE' if name == 'ml-service' else 'gigzlk_' + name.replace('-', '_')
        if item['schema'] != ('dispute' if name == 'dispute' else 'public') or item['database'] != database:
            raise ValueError('SCHEMA')
    seen = set()
    directories = set()
    for track in manifest['tracks']:
        directory = track['directory']
        if directory in directories or track['service'] not in expected:
            raise ValueError('TRACK')
        directories.add(directory)
        folder = ROOT / directory
        if not folder.resolve().is_relative_to(ROOT) or 'schema-proposals' in directory:
            raise ValueError('PATH')
        files = list(folder.glob('*/migration.sql')) if track['engine'] == 'prisma' else list(folder.glob('*.sql'))
        files.sort(key=lambda p: (int(re.match(r'V(\d+)__', p.name)[1]) if re.match(r'V(\d+)__', p.name) else 0, p.as_posix()))
        if [p.relative_to(ROOT).as_posix() for p in files] != [s['path'] for s in track['steps']]:
            raise ValueError('MIGRATION_ORDER_OR_MISSING')
        for step, path in zip(track['steps'], files):
            if step['path'] in seen:
                raise ValueError('DUPLICATE_STEP')
            seen.add(step['path'])
            digest = hashlib.sha256(path.read_text(encoding='utf-8-sig').replace('\r\n', '\n').encode()).hexdigest()
            if digest != step['sha256_lf']:
                raise ValueError('MIGRATION_HASH')
            wanted = 'administrative-separate' if path.name == '005_read_locks.sql' else 'migration-only'
            if step['authority'] != wanted:
                raise ValueError('MIGRATION_AUTHORITY')
    # Missing entire tracks must also fail, not merely missing files in a track.
    actual = set()
    for name in expected:
        base = ROOT / ('ml-service' if name == 'ml-service' else 'services/' + name)
        for suffix in ['migrations', 'prisma/migrations', 'src/main/resources/db/migration', 'shift-migrations', 'crew-migrations', 'migrations/optional']:
            folder = base / suffix
            if folder.is_dir():
                actual.add(folder.relative_to(ROOT).as_posix())
    if actual != directories:
        raise ValueError('MISSING_TRACK')
    return len(seen)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--require-approved', action='store_true')
    args = parser.parse_args()
    try:
        policy = json.loads((HERE / 'role-policy.draft.json').read_text())
        manifest = json.loads((HERE / 'migration-order.draft.json').read_text())
        count = validate(policy, manifest)
        print(f'PASS: draft structure, boundaries and {count} ordered migration hashes; no SQL executed')
        if args.require_approved:
            print('BLOCKED: production grants, database mapping and joint approvals are unratified')
            return 2
        return 0
    except (ValueError, KeyError, TypeError, OSError):
        print('FAIL: invalid ops-6 draft')
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
