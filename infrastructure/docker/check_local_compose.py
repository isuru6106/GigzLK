"""Check host bindings in normalized JSON from Docker Compose config."""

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


def main() -> int:
    try:
        errors = binding_errors(json.load(sys.stdin))
    except (ValueError, TypeError, KeyError, AttributeError):
        print("Expected normalized Docker Compose configuration JSON.", file=sys.stderr)
        return 1

    if errors:
        for error in errors:
            print(error, file=sys.stderr)
        return 1

    print("All published local Compose ports are bound to loopback.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
