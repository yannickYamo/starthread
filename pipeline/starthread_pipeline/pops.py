"""Starlink points of presence at city precision (ground dataset v2).

Starlink publishes https://geoip.starlinkisp.net/pops.csv: one row per IP prefix with the PoP site code (CLLI-style, e.g.
"sttlwax1") and an IATA airport code for its city. Starlink states no licence for the file; what we redistribute is a
derived table of distinct PoP codes with a city-level coordinate, which is the IATA airport's location from OurAirports
(public domain). A PoP is therefore drawn at airport precision with a ring, never at an address.

Run:  uv run python -m starthread_pipeline.pops ../public/data/pops.json
"""

from __future__ import annotations

import csv
import io
import json
import sys
import urllib.request
from collections import Counter
from datetime import UTC, datetime

POPS_CSV = "https://geoip.starlinkisp.net/pops.csv"
AIRPORTS_CSV = "https://davidmegginson.github.io/ourairports-data/airports.csv"
USER_AGENT = "starthread/0.1 (open-source Starlink explorer; PoP table build)"
VERSION = 1


def _get(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=120) as res:
        return res.read().decode("utf-8", "replace")


def parse_pops(text: str) -> Counter:
    """Count prefixes per (pop code, iata). Columns vary; take the last two columns that look like codes."""
    counts: Counter = Counter()
    for row in csv.reader(io.StringIO(text)):
        if len(row) < 2 or row[0].startswith("#"):
            continue
        cells = [c.strip() for c in row]
        iata = next((c.upper() for c in reversed(cells) if len(c) == 3 and c.isalpha()), None)
        code = next(
            (
                c.lower()
                for c in cells
                if 6 <= len(c) <= 10 and c.isalnum() and not c.isdigit() and c.lower() != (iata or "").lower()
            ),
            None,
        )
        if iata and code:
            counts[(code, iata)] += 1
    return counts


def airports_by_iata(text: str) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for row in csv.DictReader(io.StringIO(text)):
        iata = (row.get("iata_code") or "").strip().upper()
        if not iata or row.get("type") in ("closed", "heliport", "seaplane_base"):
            continue
        # prefer large then medium airports when a code repeats
        rank = {"large_airport": 0, "medium_airport": 1}.get(row.get("type", ""), 2)
        if iata not in out or rank < out[iata]["_rank"]:
            out[iata] = {
                "_rank": rank,
                "lat": float(row["latitude_deg"]),
                "lon": float(row["longitude_deg"]),
                "city": row.get("municipality") or row.get("name"),
                "country": row.get("iso_country"),
            }
    return out


def build(pops_text: str, airports_text: str) -> dict:
    counts = parse_pops(pops_text)
    airports = airports_by_iata(airports_text)
    nodes = []
    missing = []
    for (code, iata), n in sorted(counts.items(), key=lambda kv: -kv[1]):
        ap = airports.get(iata)
        if not ap:
            missing.append({"code": code, "iata": iata, "prefixes": n})
            continue
        nodes.append(
            {
                "id": f"pop-{code}",
                "kind": "pop",
                "name": f"{ap['city']} ({iata}) PoP",
                "code": code,
                "iata": iata,
                "lat": round(ap["lat"], 3),
                "lon": round(ap["lon"], 3),
                "precisionKm": 25.0,
                "status": "listed",
                "prefixes": n,
                "country": ap["country"],
                "source": "Starlink pops.csv (site code + IATA) · OurAirports (coordinates)",
                "licence": "pops.csv: unstated (derived table only); OurAirports: public domain",
            }
        )
    return {
        "version": VERSION,
        "builtAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "attribution": "PoP codes from Starlink's published geofeed PoP table; coordinates are the named airport's, so each PoP is a city-level point, not an address. A PoP is a terrestrial network point of presence, not a satellite feeder antenna.",
        "counts": {"pops": len(nodes), "prefixes": sum(counts.values()), "unresolvedIata": len(missing)},
        "unresolved": missing,
        "nodes": nodes,
    }


def main(out_path: str) -> int:
    doc = build(_get(POPS_CSV), _get(AIRPORTS_CSV))
    with open(out_path, "w") as f:
        json.dump(doc, f, indent=1)
    print(json.dumps({**doc["counts"], "out": out_path}))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "../public/data/pops.json"))
