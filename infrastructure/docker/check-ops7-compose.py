"""Offline Compose interpolation/policy check with generated non-secret inputs."""
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path


def main():
    root = Path(__file__).resolve().parents[2]
    manifest = root / 'infrastructure/docker/compose.production-readiness.yaml'
    text = manifest.read_text()
    with tempfile.TemporaryDirectory(prefix='gigzlk-ops7-config-') as temporary:
        folder = Path(temporary)
        placeholder = folder / 'fixture-only.txt'
        placeholder.write_text('NON_SECRET_CONFIG_VALIDATION_ONLY\n')
        values = {}
        for key in re.findall(r'\$\{([A-Z_]+):\?', text):
            values[key] = ('registry.example.invalid/fixture@sha256:' + 'a' * 64
                           if key.endswith('_IMAGE') else placeholder.as_posix())
        config = folder / 'fixture.conf'
        config.write_text(''.join(k + '=' + v + '\n' for k, v in values.items()))
        env = {k: v for k, v in os.environ.items() if k in {'PATH', 'SystemRoot', 'WINDIR', 'HOME', 'USERPROFILE', 'DOCKER_CONFIG'}}
        args = ['docker', 'compose', '--env-file', str(config), '-f', str(manifest),
                '--profile', 'observability', 'config', '--format', 'json']
        result = subprocess.run(args, capture_output=True, check=True, timeout=60, env=env)
        parsed = json.loads(result.stdout)
        assert set(parsed['services']) == {'postgres', 'redis', 'auth', 'learning', 'ingress', 'prometheus', 'grafana'}
        assert not parsed['services']['auth'].get('profiles')
        subprocess.run(['node', str(root / 'infrastructure/docker/validate-production-readiness.cjs')],
                       input=result.stdout, capture_output=True, timeout=30, check=True)
    print('OPS7_DUMMY_COMPOSE_CONFIG_AND_POLICY_PASS')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('OPS7_CONFIG_VALIDATION_FAILED')
        raise SystemExit(1) from None
