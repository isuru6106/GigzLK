import copy
import importlib.util
import json
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location('ops6', HERE / 'validate.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class PolicyTests(unittest.TestCase):
    def setUp(self):
        self.policy = json.loads((HERE / 'role-policy.draft.json').read_text())
        self.manifest = json.loads((HERE / 'migration-order.draft.json').read_text())

    def test_inventory(self):
        self.assertGreater(MODULE.validate(self.policy, self.manifest), 60)

    def test_roles_refuse_admin_membership_attributes_and_grants(self):
        for field, value in [('runtime_role', 'gigzlk_admin'), ('memberships', ['gigzlk_admin']),
                             ('privileges', ['UPDATE']), ('approved', True),
                             ('schema', 'auth'), ('database', 'gigzlk_auth'),
                             ('attributes', {'superuser': True})]:
            with self.subTest(field=field):
                policy = copy.deepcopy(self.policy)
                policy['services']['learning'][field] = value
                with self.assertRaises(ValueError):
                    MODULE.validate(policy, self.manifest)

    def test_order_missing_duplicate_hash_and_admin_step(self):
        for mutation in ['reverse', 'missing', 'duplicate', 'hash', 'authority', 'track']:
            manifest = copy.deepcopy(self.manifest)
            steps = manifest['tracks'][0]['steps']
            if mutation == 'reverse': steps.reverse()
            if mutation == 'missing': steps.pop()
            if mutation == 'duplicate': steps.append(copy.deepcopy(steps[0]))
            if mutation == 'hash': steps[0]['sha256_lf'] = '0' * 64
            if mutation == 'authority': steps[0]['authority'] = 'runtime'
            if mutation == 'track': manifest['tracks'].pop()
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                MODULE.validate(self.policy, manifest)


if __name__ == '__main__':
    unittest.main()
