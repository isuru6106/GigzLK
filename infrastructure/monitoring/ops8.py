"""Offline ops-8 rendering/validation only. No scrape, alert, secret or DB access."""

import argparse
import ipaddress
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
REQUIRED = {
    "learning",
    "auth",
    "marketplace",
    "nginx",
    "postgres",
    "redis",
    "kafka",
    "ml-service",
    "inventory",
}


def refuse():
    raise ValueError("OPS8_CONFIGURATION_INVALID")


def endpoint(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"[A-Za-z0-9][A-Za-z0-9.-]{0,252}:[1-9][0-9]{0,4}", value
    ):
        refuse()
    host, port = value.rsplit(":", 1)
    if int(port) > 65535 or any(
        word in host.lower()
        for word in (".invalid", "placeholder", "example", "replace", "localhost")
    ):
        refuse()
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        # Private DNS names are an operator-reviewed contract, not DNS resolution.
        if host.replace(".", "").isdigit():
            refuse()
    else:
        if not address.is_private:
            refuse()
    return value


def webhook(value):
    if not isinstance(value, str):
        refuse()
    parsed = urlsplit(value)
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or ":" in parsed.netloc
    ):
        refuse()
    endpoint(parsed.hostname + ":443")
    if (
        not re.fullmatch(r"/[A-Za-z0-9/_-]{1,120}", parsed.path)
        or "/bot" in parsed.path.lower()
    ):
        refuse()
    return value


def secret_path(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"/run/secrets/[A-Za-z0-9_-]{1,80}", value
    ):
        refuse()
    return value  # Reference only: never stat/open a token or private key.


def load(path):
    if Path(path).stat().st_size > 1048576:
        refuse()
    import yaml

    class Unique(yaml.SafeLoader):
        pass

    def mapping(loader, node):
        pairs = loader.construct_pairs(node)
        result = {}
        for key, value in pairs:
            if key in result:
                refuse()
            result[key] = value
        return result

    Unique.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, mapping)
    return yaml.load(Path(path).read_text(), Loader=Unique)


def render(output, env=os.environ):
    template = load(ROOT / "ops8-targets.template.json")
    targets = template["targets"]
    if set(template) != {"schemaVersion", "targets"} or template["schemaVersion"] != 1:
        refuse()
    config = load(ROOT / "prometheus/platform-readiness.json")
    config["scrape_configs"] = []
    jobs = {}
    for row in targets:
        if (
            set(row) != {"job", "service", "replica", "targetEnv", "reviewEnv"}
            or env.get(row["reviewEnv"]) != "true"
        ):
            refuse()
        jobs.setdefault(row["job"], []).append(
            {
                "targets": [endpoint(env.get(row["targetEnv"]))],
                "labels": {"service": row["service"], "replica": row["replica"]},
            }
        )
    for job, groups in jobs.items():
        config["scrape_configs"].append(
            {
                "job_name": job,
                "scheme": "http",
                "metrics_path": "/metrics",
                "scrape_timeout": "3s",
                "sample_limit": 1000,
                "body_size_limit": "128KB",
                "static_configs": groups,
                "metric_relabel_configs": [
                    {
                        "action": "labeldrop",
                        "regex": "account_id|source_id|learner_id|user_id|token|cookie|email|path|url",
                    }
                ],
            }
        )
    config["alerting"]["alertmanagers"] = [
        {
            "scheme": "http",
            "static_configs": [
                {"targets": [endpoint(env.get("OPS8_ALERTMANAGER_TARGET"))]}
            ],
        }
    ]
    alert = load(ROOT / "alertmanager/readiness.json")
    delivery = alert["receivers"][0]["webhook_configs"][0]
    delivery["url"] = webhook(env.get("OPS8_ALERT_WEBHOOK_URL"))
    delivery["http_config"]["authorization"]["credentials_file"] = secret_path(
        env.get("OPS8_ALERT_TOKEN_FILE")
    )
    alert["route"]["receiver"] = alert["receivers"][0]["name"] = "reviewed-relay"
    # Render outside Git, to a new directory; never overwrite existing config.
    prometheus_target = endpoint(env.get("OPS8_PROMETHEUS_TARGET"))
    output = output.resolve()
    if output.is_relative_to(ROOT.parents[1]) or output.exists():
        refuse()
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    for name, value in [("prometheus.yaml", config), ("alertmanager.yaml", alert)]:
        (output / name).write_text(json.dumps(value, indent=2) + "\n")
    for name in config["rule_files"]:
        (output / name).write_bytes((ROOT / "prometheus" / name).read_bytes())
    (output / "grafana-datasource.yaml").write_text(
        json.dumps(
            {
                "apiVersion": 1,
                "datasources": [
                    {
                        "name": "GigzLK ops-8",
                        "uid": "gigzlk-readiness",
                        "type": "prometheus",
                        "access": "proxy",
                        "url": "http://" + prometheus_target,
                        "isDefault": False,
                        "editable": False,
                    }
                ],
            }
        )
    )
    return validate(output)


def validate(folder):
    prometheus, alert = (
        load(folder / "prometheus.yaml"),
        load(folder / "alertmanager.yaml"),
    )
    text = json.dumps([prometheus, alert, load(folder / "grafana-datasource.yaml")])
    baseline = load(ROOT / "prometheus/platform-readiness.json")
    if (
        set(prometheus) != {"global", "scrape_configs", "rule_files", "alerting"}
        or prometheus["global"] != baseline["global"]
    ):
        refuse()
    if set(alert) != {"global", "route", "receivers"} or alert["global"] != {
        "resolve_timeout": "5m"
    }:
        refuse()
    expected_route = load(ROOT / "alertmanager/readiness.json")["route"]
    expected_route["receiver"] = "reviewed-relay"
    if alert["route"] != expected_route:
        refuse()
    if re.search(r"\.invalid|\$\{|placeholder|REPLACE_WITH", text, re.IGNORECASE):
        refuse()
    expected_jobs = {
        row["service"]: row["job"]
        for row in load(ROOT / "ops8-targets.template.json")["targets"]
    }
    seen = set()
    for job in prometheus["scrape_configs"]:
        if set(job) != {
            "job_name",
            "scheme",
            "metrics_path",
            "scrape_timeout",
            "sample_limit",
            "body_size_limit",
            "static_configs",
            "metric_relabel_configs",
        }:
            refuse()
        if (
            job.get("metrics_path") != "/metrics"
            or job.get("scheme") != "http"
            or not job.get("static_configs")
            or "file_sd_configs" in job
        ):
            refuse()
        if (
            job["scrape_timeout"] != "3s"
            or job["sample_limit"] != 1000
            or job["body_size_limit"] != "128KB"
            or job["metric_relabel_configs"]
            != [
                {
                    "action": "labeldrop",
                    "regex": "account_id|source_id|learner_id|user_id|token|cookie|email|path|url",
                }
            ]
        ):
            refuse()
        for group in job["static_configs"]:
            if set(group) != {"targets", "labels"}:
                refuse()
            labels = group.get("labels", {})
            if (
                set(labels) != {"service", "replica"}
                or labels["service"] not in REQUIRED
                or not re.fullmatch("[a-zA-Z0-9_-]{1,64}", labels["replica"])
            ):
                refuse()
            if job["job_name"] != expected_jobs[labels["service"]]:
                refuse()
            key = labels["service"], labels["replica"]
            if key in seen:
                refuse()
            seen.add(key)
            if len(group.get("targets", [])) != 1:
                refuse()
            endpoint(group["targets"][0])
    if {service for service, _ in seen} != REQUIRED:
        refuse()
    for receiver in prometheus["alerting"]["alertmanagers"]:
        if (
            set(receiver) != {"scheme", "static_configs"}
            or receiver["scheme"] != "http"
        ):
            refuse()
        for group in receiver["static_configs"]:
            for target in group["targets"]:
                endpoint(target)
    for receiver in alert["receivers"]:
        if set(receiver) != {"name", "webhook_configs"}:
            refuse()
        for delivery in receiver["webhook_configs"]:
            if set(delivery) != {"url", "send_resolved", "max_alerts", "http_config"}:
                refuse()
            if (
                delivery["send_resolved"] is not True
                or type(delivery["max_alerts"]) is not int
                or delivery["max_alerts"] != 20
            ):
                refuse()
            webhook(delivery["url"])
            http = delivery["http_config"]
            if set(http) != {"authorization", "tls_config"}:
                refuse()
            if (
                http["tls_config"].get("insecure_skip_verify") is not False
                or set(http["authorization"]) != {"type", "credentials_file"}
                or http["authorization"]["type"] != "Bearer"
            ):
                refuse()
            secret_path(http["authorization"]["credentials_file"])
    if (
        len(alert["receivers"]) != 1
        or alert["route"]["receiver"] != alert["receivers"][0]["name"]
    ):
        refuse()
    datasource = load(folder / "grafana-datasource.yaml")
    if len(datasource["datasources"]) != 1:
        refuse()
    data = datasource["datasources"][0]
    if (
        set(data) != {"name", "uid", "type", "access", "url", "isDefault", "editable"}
        or data["uid"] != "gigzlk-readiness"
        or data["type"] != "prometheus"
        or data["access"] != "proxy"
        or data["editable"] is not False
    ):
        refuse()
    if not data["url"].startswith("http://"):
        refuse()
    endpoint(data["url"][7:])
    checked = []
    for name in prometheus["rule_files"]:
        if name not in {"alerts.json", "platform-alerts.json"}:
            refuse()
        rules = load(folder / name)
        # This increment configures targets, not new alert SLOs/hold durations.
        if rules != load(ROOT / "prometheus" / name):
            refuse()
        if not rules.get("groups"):
            refuse()
        for group in rules["groups"]:
            for rule in group["rules"]:
                if (
                    not isinstance(rule.get("expr"), str)
                    or not rule["expr"].strip()
                    or not rule.get("alert")
                    or not rule.get("for")
                ):
                    refuse()
        checked.append(name)
    if set(checked) != {"alerts.json", "platform-alerts.json"}:
        refuse()
    promtool, amtool = shutil.which("promtool"), shutil.which("amtool")
    if promtool:
        subprocess.run(
            [promtool, "check", "config", str(folder / "prometheus.yaml")],
            capture_output=True,
            check=True,
            timeout=30,
        )
        subprocess.run(
            [promtool, "check", "rules", *[str(folder / name) for name in checked]],
            capture_output=True,
            check=True,
            timeout=30,
        )
    if amtool:
        subprocess.run(
            [amtool, "check-config", str(folder / "alertmanager.yaml")],
            capture_output=True,
            check=True,
            timeout=30,
        )
    return {
        "status": "PASS",
        "evidence": "OFFLINE_CONFIG_ONLY",
        "targets": len(seen),
        "promql": "PROMTOOL_PASS" if promtool else "NOT_EXECUTED_STRUCTURAL_CHECK_ONLY",
        "alertmanager": "AMTOOL_PASS" if amtool else "STRUCTURAL_CHECK_ONLY",
        "liveActivationApproved": False,
    }


class Parser(argparse.ArgumentParser):
    def error(self, _message):
        self.exit(2, "INVALID_ARGUMENT\n")


def main():
    parser = Parser(allow_abbrev=False)
    parser.add_argument("operation", choices=["render", "validate"])
    parser.add_argument("--directory", required=True, type=Path)
    args = parser.parse_args()
    try:
        result = (
            render(args.directory)
            if args.operation == "render"
            else validate(args.directory)
        )
        print(json.dumps(result))
        return 0
    except Exception:  # noqa: BLE001 - fixed public diagnostic; never echo config/credential paths
        print("OPS8_CONFIG_REFUSED", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
