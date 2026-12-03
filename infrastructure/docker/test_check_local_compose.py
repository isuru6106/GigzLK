import unittest

from check_local_compose import binding_errors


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


if __name__ == "__main__":
    unittest.main()
