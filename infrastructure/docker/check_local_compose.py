"""Check local network boundaries in normalized Docker Compose JSON."""

import argparse
import json
import sys
from ipaddress import ip_address


def is_loopback(address: str | None) -> bool:
    try:
        return ip_address(address).is_loopback
    except ValueError:
        return False


def binding_errors(config: dict) -> list[str]:
    errors = []
    for name, service in config["services"].items():
        if service.get("network_mode") == "host":
            errors.append(f"{name}: host networking bypasses loopback port bindings")
        for position, port in enumerate(service.get("ports", []), start=1):
            if not is_loopback(port.get("host_ip")):
                errors.append(f"{name}: port mapping {position} needs an explicit loopback host IP")
    return errors


def auth_overlay_errors(config: dict) -> list[str]:
    services = config["services"]
    errors = []
    if config.get("networks", {}).get("auth_private", {}).get("internal") is not True:
        errors.append("auth_private: expected an internal network")

    private_members = {
        name for name, service in services.items() if "auth_private" in service.get("networks", {})
    }
    if private_members != {"auth", "auth-migrate", "postgres"}:
        errors.append("auth_private: expected only auth, auth-migrate and postgres")

    secret_mounts = {
        name
        for name, service in services.items()
        if any(secret["source"] == "auth_database_url" for secret in service.get("secrets", []))
    }
    if secret_mounts != {"auth", "auth-migrate"}:
        errors.append("auth_database_url: expected mounts only in auth and auth-migrate")

    for name in ("auth", "auth-migrate"):
        service = services.get(name, {})
        if set(service.get("networks", {})) != {"auth_private"} or service.get("ports"):
            errors.append(f"{name}: expected only auth_private networking and no published ports")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--auth-overlay", action="store_true")
    args = parser.parse_args()
    try:
        config = json.load(sys.stdin)
        errors = binding_errors(config)
        if args.auth_overlay:
            errors.extend(auth_overlay_errors(config))
    except (ValueError, TypeError, KeyError, AttributeError):
        print("Expected normalized Docker Compose configuration JSON.", file=sys.stderr)
        return 1

    if errors:
        for error in errors:
            print(error, file=sys.stderr)
        return 1

    print("All published local Compose ports are bound to loopback.")
    if args.auth_overlay:
        print("Auth Compose network and database secret mount checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
