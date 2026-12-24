"""Write dist/data/manifest.json: sha256 per shipped data file, source commit, build time."""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import time
from pathlib import Path


def main(argv=None) -> int:
    dist = Path(argv[0] if argv else sys.argv[1])
    data = dist / "data"
    files = {
        p.relative_to(data).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(data.rglob("*"))
        if p.is_file() and p != data / "manifest.json"
    }
    try:
        commit = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    except (OSError, subprocess.CalledProcessError):
        commit = os.environ.get("GITHUB_SHA", "unknown")
    meta = json.loads((data / "meta.json").read_text()) if (data / "meta.json").exists() else {}
    out = {
        "builtMs": time.time() * 1000,
        "commit": commit,
        "files": files,
        "merge": meta.get("merge"),
        "count": meta.get("count"),
    }
    print(json.dumps(out, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
