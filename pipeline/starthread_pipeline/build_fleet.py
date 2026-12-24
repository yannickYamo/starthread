"""raw/{gp,supgp}.json -> public/data/{fleet.bin,meta.json}. Fails closed on validation errors."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .merge import merge
from .pack import pack
from .validate import ValidationError, validate


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("raw", type=Path)
    ap.add_argument("out", type=Path)
    a = ap.parse_args(argv)
    gp_p, sg_p = a.raw / "gp.json", a.raw / "supgp.json"
    gp = json.loads(gp_p.read_text()) if gp_p.exists() else []
    sg = json.loads(sg_p.read_text()) if sg_p.exists() else []
    if not gp and not sg:
        print("no new payloads; keeping previous artifact", file=sys.stderr)
        return 0
    prev = None
    meta_p = a.out / "meta.json"
    if meta_p.exists():
        prev = json.loads(meta_p.read_text()).get("count")
    merged, counts = merge(gp, sg)
    try:
        v = validate(merged, previous_count=prev)
    except ValidationError as e:
        print(f"VALIDATION FAILED, keeping previous artifact: {e}", file=sys.stderr)
        return 2
    src = {
        k: (json.loads((a.raw / "fetch_log.json").read_text()) if (a.raw / "fetch_log.json").exists() else None)
        for k in ["fetch_log"]
    }
    meta = pack(merged, a.out, counts, v, src)
    print(
        json.dumps({"count": meta["count"], "bytes": meta["bytes"], "merge": counts, "epochAgeH": v["epoch_age_h"]}),
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
