import unittest
from copy import deepcopy

from check_local_compose import auth_overlay_errors, binding_errors


class LocalComposeBindingsTests(unittest.TestCase):
    def test_accepts_loopback_bindings_and_container_only_ports(self):
        config = {
            "services": {
                "postgres": {"ports": [{"host_ip": "127.0.0.1"}]},
                "frontend": {"ports": [{"host_ip": "::1"}]},
                "internal": {"expose": ["9000"]},
            }
        }

        self.assertEqual([], binding_errors(config))

    def test_rejects_implicit_wildcard_or_non_loopback_bindings(self):
        for port in ({}, {"host_ip": "0.0.0.0"}, {"host_ip": "::"}, {"host_ip": "192.0.2.4"}):
            with self.subTest(port=port):
                config = {"services": {"redis": {"ports": [port]}}}
                self.assertEqual(
                    ["redis: port mapping 1 needs an explicit loopback host IP"],
                    binding_errors(config),
                )

    def test_rejects_host_networking_without_port_mappings(self):
        config = {"services": {"kafka": {"network_mode": "host"}}}

        self.assertEqual(
            ["kafka: host networking bypasses loopback port bindings"], binding_errors(config)
        )


class AuthOverlayTests(unittest.TestCase):
    def setUp(self):
        auth = {
            "networks": {"auth_private": None},
            "secrets": [{"source": "auth_database_url"}],
        }
        self.config = {
            "networks": {"auth_private": {"internal": True}},
            "services": {
                "auth": auth,
                "auth-migrate": deepcopy(auth),
                "postgres": {"networks": {"default": None, "auth_private": None}},
                "redis": {"networks": {"default": None}},
            },
        }

    def test_accepts_private_overlay(self):
        self.assertEqual([], auth_overlay_errors(self.config))

    def test_rejects_public_network(self):
        self.config["networks"]["auth_private"]["internal"] = False
        self.assertIn("auth_private: expected an internal network", auth_overlay_errors(self.config))

    def test_rejects_loopback_publication_and_extra_network(self):
        self.config["services"]["auth"]["ports"] = [{"host_ip": "127.0.0.1"}]
        self.config["services"]["auth-migrate"]["networks"]["default"] = None
        errors = auth_overlay_errors(self.config)
        self.assertEqual(2, len(errors))
        self.assertTrue(any(error.startswith("auth:") for error in errors))
        self.assertTrue(any(error.startswith("auth-migrate:") for error in errors))

    def test_rejects_extra_network_and_secret_recipients(self):
        redis = self.config["services"]["redis"]
        redis["networks"]["auth_private"] = None
        redis["secrets"] = [{"source": "auth_database_url"}]
        errors = auth_overlay_errors(self.config)
        self.assertIn("auth_private: expected only auth, auth-migrate and postgres", errors)
        self.assertIn("auth_database_url: expected mounts only in auth and auth-migrate", errors)


if __name__ == "__main__":
    unittest.main()
