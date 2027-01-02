"""Non-secret rotation and replay cleanup PLAN ONLY. No key/DB/remote access."""

import argparse
import json
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path


def plan(value):
    if type(value) is not dict or set(value) != {
        "schemaVersion",
        "kind",
        "reviewed",
        "cadenceDays",
        "overlapSeconds",
        "maxCredentialLifetimeSeconds",
        "clockSkewSeconds",
        "issuerReloadTested",
        "verifierOverlapTested",
        "rollbackRetained",
    }:
        raise ValueError()
    if (
        type(value["schemaVersion"]) is not int
        or value["schemaVersion"] != 1
        or value["kind"] not in {"service-signing", "jwt-secret", "database"}
        or any(
            value[k] is not True
            for k in [
                "reviewed",
                "issuerReloadTested",
                "verifierOverlapTested",
                "rollbackRetained",
            ]
        )
    ):
        raise ValueError()
    for field in [
        "cadenceDays",
        "overlapSeconds",
        "maxCredentialLifetimeSeconds",
        "clockSkewSeconds",
    ]:
        if type(value[field]) is not int or not 1 <= value[field] <= 31536000:
            raise ValueError()
    if (
        value["overlapSeconds"]
        < value["maxCredentialLifetimeSeconds"] + value["clockSkewSeconds"]
    ):
        raise ValueError()
    return {
        "status": "PLAN_ONLY",
        "kind": value["kind"],
        "cadenceDays": value["cadenceDays"],
        "steps": [
            "provision-new-with-old-retained",
            "distribute-verifiers-first",
            "verify-old-and-new-canary",
            "roll-issuers-or-pools",
            "observe-overlap-and-revocation",
            "retire-old-after-approved-window",
        ],
        "executeAllowed": False,
    }


def replay_plan(value, now):
    # No IDs, credentials, SQL execution or actual deletion capability.
    if type(value) is not dict or set(value) != {
        "schemaVersion",
        "store",
        "clockReliable",
        "retentionApproved",
        "dbNow",
        "candidateExpiries",
        "batchLimit",
    }:
        raise ValueError()
    if (
        type(value["schemaVersion"]) is not int
        or value["schemaVersion"] != 1
        or value["store"] != "ServiceAssertionReplay"
        or value["clockReliable"] is not True
        or value["retentionApproved"] is not True
    ):
        raise ValueError()
    if (
        type(value["batchLimit"]) is not int
        or not 1 <= value["batchLimit"] <= 1000
        or type(value["candidateExpiries"]) is not list
        or len(value["candidateExpiries"]) > 1000
    ):
        raise ValueError()
    db_now = datetime.fromisoformat(value["dbNow"])
    if (
        db_now.tzinfo is None
        or db_now.utcoffset() != timedelta(0)
        or abs((now - db_now).total_seconds()) > 60
    ):
        raise ValueError()
    eligible = 0
    for stamp in value["candidateExpiries"]:
        expiry = datetime.fromisoformat(stamp)
        if expiry.tzinfo is None or expiry.utcoffset() != timedelta(0):
            raise ValueError()
        eligible += db_now > expiry + timedelta(seconds=30)
    return {
        "status": "PLAN_ONLY",
        "store": "ServiceAssertionReplay",
        "eligibleCount": min(eligible, value["batchLimit"]),
        "clockBasis": "SUPPLIED_DATABASE_TIMESTAMP_NOT_VERIFIED",
        "graceSeconds": 30,
        "executeAllowed": False,
    }


class Parser(argparse.ArgumentParser):
    def error(self, _message):
        self.exit(2, "INVALID_ARGUMENT\n")


def main():
    p = Parser(allow_abbrev=False)
    p.add_argument("operation", choices=["rotation-plan", "replay-plan"])
    p.add_argument("--plan", type=Path, required=True)
    args = p.parse_args()
    try:
        if args.plan.stat().st_size > 32768:
            raise ValueError()
        value = json.loads(args.plan.read_text())
        print(
            json.dumps(
                plan(value)
                if args.operation == "rotation-plan"
                else replay_plan(value, datetime.now(UTC))
            )
        )
        return 0
    except Exception:  # noqa: BLE001 - no raw operator input or provider diagnostics
        print("OPS8_MAINTENANCE_REFUSED", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
