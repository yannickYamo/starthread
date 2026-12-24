"""Ground-network nodes for Explore: a versioned dataset with provenance, built only from
sources we may redistribute.

Source 1, OpenStreetMap (ODbL): objects whose operator is Starlink, SpaceX or Space Exploration Technologies (including
regional operators such as "Starlink Australia" and "SpaceX Canada") and that are antennas, dishes, towers or masts, plus
objects tagged communication:satellite=*. Launch-site tanks, pipelines and factories are excluded by the man_made filter.
Gateway sites appear in OSM as clusters of dishes; we cluster objects within CLUSTER_KM and publish one node per
cluster with the OSM ids, the newest edit timestamp and the cluster radius as the coordinate precision. OSM says a
site is *mapped*, never that it is operational; the status field is therefore "mapped" unless a tag says otherwise.

Not used: starlink.sx's gateways.json (a private compilation), the Hugging Face "starlink-mission-control" file (no
provenance) and the Starlink geofeed (it names the city of each IP prefix's users, not points of presence).
Points of presence and TT&C stations are therefore absent from this release and the UI says so.

Run:  uv run python -m starthread_pipeline.ground ../public/data/ground.json
"""

from __future__ import annotations

import json
import math
import sys
import time
import urllib.parse
import urllib.request
from datetime import UTC, datetime

MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]
QUERY = """[out:json][timeout:180];
(
  nwr["operator"~"Starlink|SpaceX|Space Exploration Technologies",i]["man_made"~"satellite_dish|antenna|tower|mast|communications_tower"];
  nwr["operator"~"Starlink|SpaceX",i]["communication:satellite"];
  nwr["communication:satellite"]["name"~"Starlink",i];
);
out center meta 3000;"""
USER_AGENT = "starthread/0.1 (open-source Starlink explorer; ground-node build)"
CLUSTER_KM = 3.0
VERSION = 1


def _haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    r = 6371.0088
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp = p2 - p1
    dl = math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def fetch_osm() -> dict:
    """Try each mirror with edit metadata, then without (timestamps are provenance, not a requirement)."""
    last: Exception | None = None
    for meta in (True, False):
        query = QUERY if meta else QUERY.replace("out center meta", "out center tags")
        for url in MIRRORS:
            req = urllib.request.Request(
                url,
                data=("data=" + urllib.parse.quote(query)).encode(),
                headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            )
            try:
                with urllib.request.urlopen(req, timeout=240) as res:
                    doc = json.load(res)
                    doc["_mirror"] = url
                    doc["_meta"] = meta
                    return doc
            except Exception as ex:
                print(f"{url} ({'meta' if meta else 'tags'}): {ex}", file=sys.stderr)
                last = ex
    raise RuntimeError(f"all Overpass mirrors failed: {last}")


def _point(e: dict) -> tuple[float, float] | None:
    if "lat" in e:
        return (e["lat"], e["lon"])
    c = e.get("center")
    return (c["lat"], c["lon"]) if c else None


def cluster(elements: list[dict]) -> list[dict]:
    """Greedy clustering within CLUSTER_KM; each cluster becomes one node."""
    nodes: list[dict] = []
    for e in elements:
        p = _point(e)
        if not p:
            continue
        tags = e.get("tags", {})
        for n in nodes:
            if _haversine_km(p, (n["lat"], n["lon"])) <= CLUSTER_KM:
                n["_pts"].append(p)
                n["osm"].append(f"{e['type']}/{e['id']}")
                n["_ts"].append(e.get("timestamp", ""))
                n["_names"].add(tags.get("name", ""))
                n["dishes"] += 1 if tags.get("man_made") in ("satellite_dish", "antenna") else 0
                break
        else:
            nodes.append(
                {
                    "lat": p[0],
                    "lon": p[1],
                    "_pts": [p],
                    "osm": [f"{e['type']}/{e['id']}"],
                    "_ts": [e.get("timestamp", "")],
                    "_names": {tags.get("name", "")},
                    "dishes": 1 if tags.get("man_made") in ("satellite_dish", "antenna") else 0,
                }
            )
    out = []
    for n in nodes:
        lat = sum(p[0] for p in n["_pts"]) / len(n["_pts"])
        lon = sum(p[1] for p in n["_pts"]) / len(n["_pts"])
        radius = max((_haversine_km((lat, lon), p) for p in n["_pts"]), default=0.0)
        names = sorted(x for x in n["_names"] if x)
        if not names:  # OSM has no name: say where it is instead of pretending
            names = [f"Mapped site {abs(lat):.2f}°{'N' if lat >= 0 else 'S'} {abs(lon):.2f}°{'E' if lon >= 0 else 'W'}"]
        text = " ".join(names).lower()
        kind = (
            "gateway"
            if (n["dishes"] >= 2 or "gateway" in text or "gsn" in text or "ground station" in text)
            else "unknown"
        )
        out.append(
            {
                "id": f"osm-{n['osm'][0].replace('/', '-')}",
                "kind": kind,
                "name": names[0],
                "lat": round(lat, 5),
                "lon": round(lon, 5),
                "precisionKm": round(max(radius, 0.05), 2),
                "status": "mapped",
                "dishes": n["dishes"],
                "source": "OpenStreetMap",
                "licence": "ODbL 1.0",
                "osmIds": n["osm"][:40],
                "lastEdit": max(n["_ts"]) if any(n["_ts"]) else None,
            }
        )
    out.sort(key=lambda x: (x["kind"] != "gateway", -x["dishes"], x["name"]))
    return out


def main(out_path: str) -> int:
    t0 = time.time()
    raw = fetch_osm()
    elements = raw.get("elements", [])
    nodes = cluster(elements)
    doc = {
        "version": VERSION,
        "builtAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "osmDataDate": raw.get("osm3s", {}).get("timestamp_osm_base"),
        "fetchedFrom": raw.get("_mirror"),
        "editTimestamps": raw.get("_meta", False),
        "attribution": "© OpenStreetMap contributors, ODbL 1.0. Sites are mapped by volunteers; absence of a site here is not evidence that none exists, and 'mapped' is not a claim that a site is operational.",
        "coverage": "incomplete worldwide; points of presence and TT&C stations are not included (no redistributable source)",
        "counts": {
            "osmElements": len(elements),
            "nodes": len(nodes),
            "gateways": sum(1 for n in nodes if n["kind"] == "gateway"),
            "unknown": sum(1 for n in nodes if n["kind"] == "unknown"),
        },
        "nodes": nodes,
    }
    with open(out_path, "w") as f:
        json.dump(doc, f, indent=1)
    print(json.dumps({**doc["counts"], "seconds": round(time.time() - t0, 1), "out": out_path}))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "../public/data/ground.json"))
