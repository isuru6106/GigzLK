"""Dedicated ops-7 runner only; fixed errors, no secret/config/container-log output."""

import json
import os
import re
import subprocess
import sys
from pathlib import Path

BASE = Path('/srv/gigzlk/ops-7')
CONFIG = Path('/etc/gigzlk/ops-7/releases')
SERVICES = {'postgres', 'redis', 'auth', 'learning', 'ingress', 'prometheus', 'grafana'}


def command(args, *, timeout=60):
    # Never echo child diagnostics: Compose may include interpolated credentials.
    return subprocess.run(args, capture_output=True, timeout=timeout, check=True,
                          env={k: v for k, v in os.environ.items()
                               if k in {'PATH', 'HOME', 'DOCKER_HOST', 'XDG_RUNTIME_DIR'}}).stdout


def compose(sha):
    if not re.fullmatch('[a-f0-9]{40}', sha):
        raise ValueError()
    release = BASE / 'releases' / sha
    manifest = release / 'infrastructure/docker/compose.production-readiness.yaml'
    config = CONFIG / (sha + '.conf')
    if release.is_symlink() or not manifest.is_file() or not config.is_file() or config.is_symlink():
        raise ValueError()
    if command(['git', '-C', str(release), 'rev-parse', 'HEAD']).decode().strip() != sha:
        raise ValueError()
    if command(['git', '-C', str(release), 'status', '--porcelain', '--untracked-files=all']).strip():
        raise ValueError()
    # auth is an unconditional service here. observability is the only required
    # profile; never merge this candidate with the local auth-profile manifests.
    return ['docker', 'compose', '--project-name', 'ops-7', '--env-file', str(config),
            '-f', str(manifest), '--profile', 'observability']


def resolved(args, release):
    raw = command(args + ['config', '--format', 'json'])
    config = json.loads(raw)
    if set(config['services']) != SERVICES or config['services']['auth'].get('profiles'):
        raise ValueError()
    validator = BASE / 'releases' / release / 'infrastructure/docker/validate-production-readiness.cjs'
    subprocess.run(['node', str(validator)], input=raw, capture_output=True, timeout=30, check=True)
    return config


def healthy(args):
    ids = command(args + ['ps', '--all', '--quiet']).decode().split()
    if len(ids) != len(SERVICES):
        raise ValueError()
    records = json.loads(command(['docker', 'inspect', *ids]))
    seen = set()
    for item in records:
        labels = item['Config']['Labels']
        name = labels.get('com.docker.compose.service')
        if (labels.get('com.docker.compose.project') != 'ops-7' or name in seen
                or item['State'].get('Status') != 'running'
                or item['State'].get('Health', {}).get('Status') != 'healthy'):
            raise ValueError()
        seen.add(name)
    if seen != SERVICES:
        raise ValueError()


def deploy(sha):
    BASE.mkdir(exist_ok=True)
    # Host lock also serializes manual invocations, not just GitHub jobs.
    import fcntl
    with (BASE / 'deploy.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        state = BASE / 'current-sha'
        previous = state.read_text().strip()  # No first-install bypass.
        old, new = compose(previous), compose(sha)
        old_config, new_config = resolved(old, previous), resolved(new, sha)
        # An application rollback cannot roll back a database/cache upgrade.
        for name in ('postgres', 'redis'):
            if old_config['services'][name] != new_config['services'][name]:
                raise ValueError()
        healthy(old)  # Abort before mutation if the established stack is unhealthy.
        command(new + ['pull', '--policy', 'always'], timeout=600)
        # Rollback artifacts must already exist locally before changing anything.
        for service in old_config['services'].values():
            command(['docker', 'image', 'inspect', service['image']])
        attempted = False
        try:
            attempted = True
            command(new + ['up', '-d', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '180'], timeout=300)
            healthy(new)
            temporary = BASE / 'current-sha.pending'
            temporary.write_text(sha + '\n')
            temporary.replace(state)
        except BaseException:
            if attempted:
                try:
                    command(old + ['up', '-d', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '180'], timeout=300)
                    healthy(old)
                    print('DEPLOY_FAILED_ROLLBACK_HEALTHY', file=sys.stderr)
                except BaseException:
                    print('DEPLOY_FAILED_ROLLBACK_FAILED_OPERATOR_REQUIRED', file=sys.stderr)
            raise
    print('OPS7_READINESS_DEPLOY_HEALTHY_NOT_ACTIVATION_APPROVAL')


def main():
    try:
        if len(sys.argv) != 2:
            raise ValueError()
        deploy(sys.argv[1])
        return 0
    except BaseException:
        print('OPS7_DEPLOY_FAILED_NO_PRIVATE_DIAGNOSTICS', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
