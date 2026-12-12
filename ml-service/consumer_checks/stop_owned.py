"""Stop only this harness's exact nonce-owned containers, without deleting anything."""

import json
import os
import re
import subprocess
from pathlib import Path


def main():
    path = Path(os.environ["MEMBER4_OWNED_FIXTURE"])
    config = json.loads(path.read_text())
    nonce = config["nonce"]
    if not isinstance(nonce, str) or not re.fullmatch("[0-9a-f]{32}", nonce):
        raise ValueError("Invalid fixture identity")
    names = [config["kafka"], config["pg"]]
    if names != ["member4-ml-kafka-" + nonce[:12], "member4-ml-pg-" + nonce[:12]]:
        raise ValueError("Not an owned fixture manifest")
    for name in names:
        label = subprocess.check_output(
            [
                "docker",
                "inspect",
                "--format",
                '{{index .Config.Labels "member4.fixture"}}',
                name,
            ],
            text=True,
        ).strip()
        if label != nonce:
            raise ValueError("Fixture ownership changed; nothing stopped")
    subprocess.run(
        ["docker", "stop", *names], check=True, capture_output=True, text=True
    )
    print("Only nonce-owned test containers stopped; no containers/volumes removed")


if __name__ == "__main__":
    main()
