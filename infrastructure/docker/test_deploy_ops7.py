"""No Docker, VM, secret or network operations; deployment control-flow fixtures."""
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('deploy_ops7', Path(__file__).with_name('deploy-ops7.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class DeployTests(unittest.TestCase):
    def test_no_secret_output_and_no_build_or_prune(self):
        source = Path(module.__file__).read_text()
        self.assertIn('capture_output=True', source)
        self.assertNotIn("'--build'", source)
        self.assertNotIn("'prune'", source)

    def test_health_rejects_unhealthy_duplicate_and_foreign_containers(self):
        healthy = [{'Config': {'Labels': {'com.docker.compose.project': 'ops-7', 'com.docker.compose.service': name}},
                    'State': {'Status': 'running', 'Health': {'Status': 'healthy'}}} for name in module.SERVICES]
        for mode in ('healthy', 'unhealthy', 'foreign', 'duplicate', 'missing'):
            rows = json.loads(json.dumps(healthy))
            if mode == 'unhealthy': rows[0]['State']['Health']['Status'] = 'unhealthy'
            if mode == 'foreign': rows[0]['Config']['Labels']['com.docker.compose.project'] = 'other'
            if mode == 'duplicate': rows[-1] = rows[0]
            ids = ['id'] * (6 if mode == 'missing' else 7)
            with patch.object(module, 'command', side_effect=[' '.join(ids).encode(), json.dumps(rows).encode()]):
                if mode == 'healthy': module.healthy(['fixture'])
                else:
                    with self.assertRaises(ValueError): module.healthy(['fixture'])

    def test_invalid_revision_rejected_before_commands(self):
        with patch.object(module, 'command') as command:
            for value in ('main', '../main', 'a' * 39, 'x' * 40):
                with self.assertRaises(ValueError): module.compose(value)
            command.assert_not_called()

    def test_preflight_aborts_and_failed_update_rolls_back_without_state_change(self):
        for stage in ('success', 'preflight', 'update', 'rollback'):
            with tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary); state = root / 'current-sha'; state.write_text('a' * 40)
                calls = []
                def command(args, **_):
                    calls.append(args)
                    if 'up' in args and (args[0] == 'b' * 40 or stage == 'rollback') and stage in ('update', 'rollback'):
                        raise RuntimeError('fixture-only')
                    return b''
                config = {'services': {name: {'image': 'fixture@sha256:' + 'a' * 64} for name in module.SERVICES}}
                with patch.object(module, 'BASE', root), patch.object(module, 'compose', side_effect=lambda sha: [sha]), patch.object(module, 'resolved', return_value=config), patch.object(module, 'command', side_effect=command), patch.object(module, 'healthy', side_effect=ValueError() if stage == 'preflight' else None), patch.dict(sys.modules, {'fcntl': SimpleNamespace(LOCK_EX=1, LOCK_NB=2, flock=lambda *_: None)}):
                    if stage == 'success': module.deploy('b' * 40)
                    else:
                        with self.assertRaises((ValueError, RuntimeError)): module.deploy('b' * 40)
                self.assertEqual(state.read_text().strip(), ('b' if stage == 'success' else 'a') * 40)
                updates = [call for call in calls if 'up' in call]
                self.assertEqual(len(updates), 0 if stage == 'preflight' else 2 if stage in ('update', 'rollback') else 1)

    def test_database_upgrade_or_missing_initial_state_never_runs_up(self):
        for stage in ('database', 'bootstrap'):
            with tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                if stage == 'database': (root / 'current-sha').write_text('a' * 40)
                old = {'services': {name: {'image': 'same'} for name in module.SERVICES}}
                new = json.loads(json.dumps(old)); new['services']['postgres']['image'] = 'different'
                with patch.object(module, 'BASE', root), patch.object(module, 'compose', side_effect=lambda sha: [sha]), patch.object(module, 'resolved', side_effect=[old, new]), patch.object(module, 'command') as command, patch.dict(sys.modules, {'fcntl': SimpleNamespace(LOCK_EX=1, LOCK_NB=2, flock=lambda *_: None)}):
                    with self.assertRaises((ValueError, FileNotFoundError)): module.deploy('b' * 40)
                    command.assert_not_called()

    def test_compose_invocation_does_not_inherit_ambient_secret_overrides(self):
        with patch.dict(module.os.environ, {'POSTGRES_PASSWORD': 'SENTINEL', 'AUTH_IMAGE': 'override', 'COMPOSE_PROFILES': 'unsafe'}):
            with patch.object(module.subprocess, 'run', return_value=SimpleNamespace(stdout=b'')) as run:
                module.command(['fixture'])
                env = run.call_args.kwargs['env']
                self.assertNotIn('POSTGRES_PASSWORD', env)
                self.assertNotIn('AUTH_IMAGE', env)
                self.assertNotIn('COMPOSE_PROFILES', env)

    def test_workflow_is_dispatch_only_serialized_and_environment_gated(self):
        workflow = Path(module.__file__).resolve().parents[2] / '.github/workflows/deploy.yml'
        text = workflow.read_text()
        for expected in ('workflow_dispatch:', 'needs: validate', 'environment: production-ops-7',
                         'cancel-in-progress: false', "github.ref == 'refs/heads/main'", 'gigzlk-ops-7'):
            self.assertIn(expected, text)
        for forbidden in ('  push:', 'git pull', 'docker image prune', 'SERVER_SSH_KEY', 'compose.services.yaml'):
            self.assertNotIn(forbidden, text)


if __name__ == '__main__':
    unittest.main()
