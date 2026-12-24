"""Where Starlink’s network meets the internet.
PeeringDB's public record for AS14593 (SpaceX Starlink), its colocation facilities with their coordinates, and its
ports on internet exchanges. A point of presence (PoP, e.g. `snjecax1`, Starlink's site code for San Jose, CA) is a
city-level point; the facilities near it are the buildings where its routers interconnect, and the exchanges are the
shared fabrics (SFMIX, Equinix IX San Jose, ...) where it peers with other networks. Every number is what the
network declares on PeeringDB, not a measurement.

  uv run python -m starthread_pipeline.peering          # fetch (cached under raw/peeringdb) and write peering.json
"""

from __future__ import annotations

import json
import sys
import time
import urllib.request
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
API = "https://www.peeringdb.com/api"
ASN = 14593
USER_AGENT = "starthread/0.1 (open-source Starlink explorer; PeeringDB public data)"
ATTRIBUTION = (
    "PeeringDB (peeringdb.com), the network's own declarations, used under the PeeringDB Acceptable Use Policy"
)


def _get(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.load(res)


def fetch(cache: Path) -> tuple[dict, list[dict], list[dict]]:
    """The network (with its facility and exchange links), the facilities and the exchanges; cached on disk."""
    cache.mkdir(parents=True, exist_ok=True)
    net_path, fac_path, ix_path = cache / f"net-{ASN}.json", cache / "facs.json", cache / "ixs.json"
    if not net_path.exists():
        net_path.write_text(json.dumps(_get(f"{API}/net?asn={ASN}&depth=2")))
    net = json.loads(net_path.read_text())["data"][0]
    if not fac_path.exists():
        ids = ",".join(str(i) for i in sorted({f["fac_id"] for f in net["netfac_set"]}))
        time.sleep(3)  # anonymous PeeringDB use is rate-limited
        fac_path.write_text(json.dumps(_get(f"{API}/fac?id__in={ids}")))
    if not ix_path.exists():
        ids = ",".join(str(i) for i in sorted({x["ix_id"] for x in net["netixlan_set"]}))
        time.sleep(3)
        ix_path.write_text(json.dumps(_get(f"{API}/ix?id__in={ids}")))
    return net, json.loads(fac_path.read_text())["data"], json.loads(ix_path.read_text())["data"]


def build(net: dict, facs: list[dict], ixs: list[dict], fetched_at: str) -> dict:
    """Facilities with coordinates, and exchanges with their port count and total declared port speed."""
    facilities = sorted(
        (
            {
                "id": f"fac-{f['id']}",
                "name": f["name"],
                "operator": f.get("org_name") or "",
                "address": ", ".join(p for p in (f.get("address1"), f.get("city"), f.get("country")) if p),
                "city": f.get("city") or "",
                "country": f.get("country") or "",
                "lat": round(f["latitude"], 5),
                "lon": round(f["longitude"], 5),
            }
            for f in facs
            if f.get("latitude") is not None and f.get("longitude") is not None
        ),
        key=lambda x: (x["country"], x["city"], x["name"]),
    )
    ports: dict[int, list[dict]] = defaultdict(list)
    for p in net["netixlan_set"]:
        if p.get("status", "ok") == "ok":
            ports[p["ix_id"]].append(p)
    exchanges = sorted(
        (
            {
                "id": f"ix-{x['id']}",
                "name": x["name"],
                "longName": x.get("name_long") or x["name"],
                "city": x.get("city") or "",
                "country": x.get("country") or "",
                "ports": len(ports[x["id"]]),
                "speedGbps": round(sum(p.get("speed") or 0 for p in ports[x["id"]]) / 1000, 1),
            }
            for x in ixs
            if ports[x["id"]]
        ),
        key=lambda x: (x["country"], x["city"], x["name"]),
    )
    return {
        "version": 1,
        "fetchedAt": fetched_at,
        "network": {"asn": net["asn"], "name": net["name"], "facilities": len(facilities), "exchanges": len(exchanges)},
        "source": f"{API}/net?asn={ASN}",
        "attribution": ATTRIBUTION,
        "facilities": facilities,
        "exchanges": exchanges,
    }


def main(argv: list[str] | None = None) -> int:
    cache = ROOT / "raw" / "peeringdb"
    net, facs, ixs = fetch(cache)
    fetched = datetime.fromtimestamp((cache / f"net-{ASN}.json").stat().st_mtime, UTC).isoformat(timespec="seconds")
    doc = build(net, facs, ixs, fetched)
    out = ROOT / "public" / "data" / "peering.json"
    out.write_text(json.dumps(doc, indent=1) + "\n")
    print(json.dumps({**doc["network"], "out": str(out)}))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
