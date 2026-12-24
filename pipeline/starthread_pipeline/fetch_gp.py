"""Fetch CelesTrak GP and SupGP for Starlink, once each, honouring the usage policy.

- One request per endpoint per run. Any non-200 (403 = "not updated since your last
  download", 503, ...) writes nothing for that endpoint and exits 0 so the caller keeps
  its previous artifact. Never retries.
- Sends an identifying User-Agent as CelesTrak asks.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import httpx

UA = "starthread-fleet/0.1 (+https://github.com/starthread; data pipeline)"
# One constellation per run. CelesTrak serves Amazon Leo under its pre-rebrand name "kuiper" (GP group and a SupGP file
# republished with Amazon's permission); every fetch stays on JSON because six-digit catalogue ids (issued since
# 2026-07-11) are omitted from TLE format.
GROUPS = {
    "starlink": {
        "gp": "https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=json",
        "supgp": "https://celestrak.org/NORAD/elements/supplemental/sup-gp.php?FILE=starlink&FORMAT=json",
    },
    "kuiper": {
        "gp": "https://celestrak.org/NORAD/elements/gp.php?GROUP=kuiper&FORMAT=json",
        "supgp": "https://celestrak.org/NORAD/elements/supplemental/sup-gp.php?FILE=kuiper&FORMAT=json",
    },
}
ENDPOINTS = GROUPS["starlink"]


def fetch_once(name: str, url: str, out: Path) -> dict:
    t0 = time.time()
    try:
        r = httpx.get(url, headers={"User-Agent": UA}, timeout=60, follow_redirects=False)
    except httpx.HTTPError as e:
        return {"endpoint": name, "status": "error", "detail": str(e)[:200]}
    rec = {"endpoint": name, "http": r.status_code, "seconds": round(time.time() - t0, 1)}
    if r.status_code != 200:
        rec["status"] = "skipped"
        rec["detail"] = r.text[:200]
        return rec
    try:
        data = r.json()
        if (
            not isinstance(data, list)
            or not data
            or any(not isinstance(row, dict) or "NORAD_CAT_ID" not in row for row in data)
        ):
            raise ValueError("Expected a nonempty list of orbital records with NORAD_CAT_ID")
    except ValueError as e:
        rec["status"] = "bad-payload"
        rec["detail"] = str(e)[:200]
        return rec
    out.write_bytes(r.content)
    rec["status"] = "ok"
    rec["records"] = len(data)
    rec["bytes"] = len(r.content)
    return rec


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=Path("raw"))
    ap.add_argument("--only", choices=list(ENDPOINTS), nargs="*")
    ap.add_argument("--group", choices=list(GROUPS), default="starlink")
    a = ap.parse_args(argv)
    a.out.mkdir(parents=True, exist_ok=True)
    log = []
    for name, url in GROUPS[a.group].items():
        if a.only and name not in a.only:
            continue
        rec = fetch_once(name, url, a.out / f"{name}.json")
        log.append(rec)
        print(json.dumps(rec), file=sys.stderr)
    (a.out / "fetch_log.json").write_text(json.dumps(log, indent=1))
    return 0  # never fail the job on a refused download


if __name__ == "__main__":
    raise SystemExit(main())
