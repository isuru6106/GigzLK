"""Offline fixtures only: no scrape, alert delivery, keys, DB or VM."""

import importlib.util
import json
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch


def module(name, filename):
    spec = importlib.util.spec_from_file_location(
        name, Path(__file__).with_name(filename)
    )
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


ops = module("ops8", "ops8.py")
maintenance = module("maintenance", "ops8-maintenance.py")


def environment():
    env = {}
    for i, row in enumerate(
        ops.load(ops.ROOT / "ops8-targets.template.json")["targets"]
    ):
        env[row["targetEnv"]] = "fixture-" + str(i) + ":9100"
        env[row["reviewEnv"]] = "true"
    env.update(
        OPS8_ALERTMANAGER_TARGET="fixture-alertmanager:9093",
        OPS8_PROMETHEUS_TARGET="fixture-prometheus:9090",
        OPS8_ALERT_WEBHOOK_URL="https://fixture-relay.internal/alerts",
        OPS8_ALERT_TOKEN_FILE="/run/secrets/fixture_token",
    )
    return env


class MonitoringTests(unittest.TestCase):
    def test_render_then_validate_no_secret_reads_or_network_and_preserves_rules(self):
        with (
            tempfile.TemporaryDirectory() as temporary,
            patch.object(ops.shutil, "which", return_value=None),
        ):
            root = Path(temporary) / "rendered"
            report = ops.render(root, environment())
            self.assertEqual(report["targets"], 9)
            self.assertFalse(report["liveActivationApproved"])
            self.assertEqual(report["promql"], "NOT_EXECUTED_STRUCTURAL_CHECK_ONLY")
            for name in ["alerts.json", "platform-alerts.json"]:
                self.assertEqual(
                    (root / name).read_bytes(),
                    (ops.ROOT / "prometheus" / name).read_bytes(),
                )
            self.assertEqual(ops.validate(root), report)
            with self.assertRaises(ValueError):
                ops.render(root, environment())

    def test_missing_unapproved_and_placeholder_targets_are_refused(self):
        for mode in ["missing", "unapproved", "placeholder", "url", "public-ip"]:
            env = environment()
            if mode == "missing":
                del env["OPS8_AUTH_TARGET"]
            if mode == "unapproved":
                env["OPS8_AUTH_METRICS_REVIEWED"] = "false"
            if mode == "placeholder":
                env["OPS8_AUTH_TARGET"] = "auth.invalid:9100"
            if mode == "url":
                env["OPS8_AUTH_TARGET"] = "https://auth/token"
            if mode == "public-ip":
                env["OPS8_AUTH_TARGET"] = "8.8.8.8:9100"
            with (
                tempfile.TemporaryDirectory() as temporary,
                self.assertRaises(ValueError),
            ):
                ops.render(Path(temporary) / "output", env)

    def test_validation_refuses_missing_labels_inline_tokens_and_invalid_webhook(self):
        for mode in ["labels", "token", "webhook", "rule"]:
            with (
                tempfile.TemporaryDirectory() as temporary,
                patch.object(ops.shutil, "which", return_value=None),
            ):
                root = Path(temporary) / "output"
                ops.render(root, environment())
                file = root / (
                    "alertmanager.yaml"
                    if mode in ["token", "webhook"]
                    else "prometheus.yaml"
                )
                data = ops.load(file)
                if mode == "labels":
                    del data["scrape_configs"][0]["static_configs"][0]["labels"][
                        "replica"
                    ]
                if mode == "token":
                    data["receivers"][0]["webhook_configs"][0]["http_config"][
                        "authorization"
                    ]["credentials"] = "SENTINEL"
                if mode == "webhook":
                    data["receivers"][0]["webhook_configs"][0]["url"] = (
                        "https://receiver.invalid/alerts"
                    )
                if mode == "rule":
                    data["rule_files"] = ["../elsewhere"]
                file.write_text(json.dumps(data))
                with self.assertRaises(ValueError):
                    ops.validate(root)

    def test_tool_failure_is_not_structural_success(self):
        with (
            tempfile.TemporaryDirectory() as temporary,
            patch.object(ops.shutil, "which", return_value=None),
        ):
            root = Path(temporary) / "output"
            ops.render(root, environment())
            with (
                patch.object(ops.shutil, "which", return_value="fixture-tool"),
                patch.object(
                    ops.subprocess, "run", side_effect=RuntimeError("SENTINEL")
                ),
                self.assertRaises(RuntimeError),
            ):
                ops.validate(root)

    def test_duplicate_yaml_keys_refused(self):
        with tempfile.TemporaryDirectory() as temporary:
            p = Path(temporary) / "config.yaml"
            p.write_text("key: 1\nkey: 2\n")
            with self.assertRaises(ValueError):
                ops.load(p)

    def test_webhook_never_embeds_token_or_disables_https(self):
        for value in [
            "http://relay.internal/alerts",
            "https://token@relay.internal/alerts",
            "https://relay.internal/botTOKEN/sendMessage",
            "https://relay.internal/alerts?token=secret",
            "https://relay.invalid/alerts",
        ]:
            with self.assertRaises(ValueError):
                ops.webhook(value)


class MaintenanceTests(unittest.TestCase):
    def test_rotation_is_refused_until_reviewed_and_overlap_covers_lifetime(self):
        value = json.loads(
            Path(__file__).with_name("ops8-rotation.example.json").read_text()
        )
        with self.assertRaises(ValueError):
            maintenance.plan(value)
        for key in [
            "reviewed",
            "issuerReloadTested",
            "verifierOverlapTested",
            "rollbackRetained",
        ]:
            value[key] = True
        self.assertFalse(maintenance.plan(value)["executeAllowed"])
        value["overlapSeconds"] = 1
        with self.assertRaises(ValueError):
            maintenance.plan(value)

    def test_replay_strict_expiry_plus_30_db_clock_and_batch_bounds(self):
        now = datetime.now(UTC)
        value = {
            "schemaVersion": 1,
            "store": "ServiceAssertionReplay",
            "clockReliable": True,
            "retentionApproved": True,
            "dbNow": now.isoformat(),
            "candidateExpiries": [
                (now - timedelta(seconds=n)).isoformat() for n in [31, 30, 29]
            ],
            "batchLimit": 100,
        }
        result = maintenance.replay_plan(value, now)
        self.assertEqual(result["eligibleCount"], 1)
        self.assertFalse(result["executeAllowed"])
        for key, replacement in [
            ("clockReliable", False),
            ("retentionApproved", False),
            ("store", "AuthAdmissionReservation"),
            ("dbNow", (now - timedelta(minutes=2)).isoformat()),
            ("batchLimit", 0),
        ]:
            bad = dict(value)
            bad[key] = replacement
            with self.assertRaises(ValueError):
                maintenance.replay_plan(bad, now)


if __name__ == "__main__":
    unittest.main()
