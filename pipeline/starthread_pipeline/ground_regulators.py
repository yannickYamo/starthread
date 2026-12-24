"""Starlink gateways outside the United States from national regulators' open registers (ADR-010
amendment): each source stays a source, every site keeps its regulator, licence and precision.

| Country | Register | File | Licence |
| --- | --- | --- | --- |
| Brazil | ANATEL, earth stations | dadosabertos/paineis_de_dados/outorga_e_licenciamento/estacoes_terrenas.zip | CC BY 4.0 |
| Australia | ACMA, Register of Radiocommunications Licences | cdn.acma.gov.au/rrl/spectra_rrl.zip | ACMA licence (derived data may be redistributed) |
| Canada | ISED, TAFL satellite | ic.gc.ca/engineering/SMS_TAFL_Files/TAFL_LTAF_Satellite.zip | Open Government Licence – Canada |
| UK | Ofcom, Wireless Telegraphy Register | static.ofcom.org.uk/static/radiolicensing/html/register/WTR.csv | Open Government Licence v3 |

Plus a short list of sites a regulator documents in prose (a licence notice, a filing), placed at the town with a
10 km precision, and no community-reported site: those are leads, not data.

The registers are large (the ACMA zip is 640 MB unpacked), so this module reads them from a local folder:
    python -m starthread_pipeline.ground_regulators RAW_DIR
with RAW_DIR/anatel/estacoes_terrenas_individuais.csv, RAW_DIR/acma/{client,licence,device_details,site}.csv,
RAW_DIR/ised/TAFL_LTAF_Satellite.csv and RAW_DIR/ofcom/WTR.csv.

Sites of one source closer than 1 km merge into one gateway (an address often holds several licences or antenna
records). A regulator site within 3 km of an OpenStreetMap-mapped site supersedes it, so a gateway is counted once."""

from __future__ import annotations

import contextlib
import csv
import json
import math
import re
import sys
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path

MERGE_KM = 1.0
SUPERSEDE_KM = 3.0

LICENCES = {
    "ANATEL": "CC BY 4.0, Agência Nacional de Telecomunicações (Dados Abertos)",
    "ACMA": "ACMA Register of Radiocommunications Licences, redistribution of derived data permitted (LICENCE.TXT)",
    "ISED": "Open Government Licence – Canada, Innovation, Science and Economic Development Canada",
    "Ofcom": "Open Government Licence v3.0, Ofcom Wireless Telegraphy Register",
}

# Sites a regulator documents in prose, placed at the town (precision 10 km); research note 2026-10-27.
DOCUMENTED = [
    ("Ibeju-Lekki, Lagos", "NG", 6.45, 3.95, "NCC (Nigeria), gateway earth station licence 2022–2032"),
    ("Ikire, Osun", "NG", 7.37, 4.19, "NCC (Nigeria), gateway earth station licence 2022–2032"),
    ("Åfjord", "NO", 63.96, 10.19, "Starlink Norway AS letter to Nkom, 2024-04-29"),
    ("Garrettstown, Co. Cork", "IE", 51.64, -8.58, "ComReg document 25/36"),
    ("Villenave-d'Ornon", "FR", 44.78, -0.54, "Arcep authorisation"),
    ("Hitachinaka, Ibaraki", "JP", 36.40, 140.53, "MIC radio licence record, 2022-08-05"),
    ("Fawley, Hampshire", "GB", 50.82, -1.34, "Ofcom licence 1293217"),
]


# The WTR gives grid references, not names: the places the licences are for (Ofcom gateway licence pages).
UK_PLACES = [
    ("Goonhilly, Cornwall", 50.0485, -5.1793),
    ("Morn Hill, Winchester", 51.0602, -1.2638),
    ("Chalfont Grove, Buckinghamshire", 51.6135, -0.5761),
    ("Wherstead, Suffolk", 52.0185, 1.1482),
    ("Woodwalton, Cambridgeshire", 52.4052, -0.2191),
    ("East London", 51.4996, 0.1681),
    ("Harlow, Essex", 51.7673, 0.0639),
]


def uk_name(lat: float, lon: float, fallback: str) -> str:
    best = min(UK_PLACES, key=lambda p: haversine_km((p[1], p[2]), (lat, lon)))
    return best[0] if haversine_km((best[1], best[2]), (lat, lon)) <= 5 else fallback


def haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    r = math.pi / 180
    h = (
        math.sin((b[0] - a[0]) * r / 2) ** 2
        + math.cos(a[0] * r) * math.cos(b[0] * r) * math.sin((b[1] - a[1]) * r / 2) ** 2
    )
    return 2 * 6371.0088 * math.asin(math.sqrt(h))


def merge(sites: list[dict], km: float = MERGE_KM) -> list[dict]:
    """Greedy single-link merge of one source's sites within `km`; the first keeps its name, counts add up."""
    out: list[dict] = []
    for s in sites:
        near = next((o for o in out if haversine_km((o["lat"], o["lon"]), (s["lat"], s["lon"])) <= km), None)
        if near is None:
            out.append(dict(s))
            continue
        near["records"] += s["records"]
        near["dishes"] = (near["dishes"] or 0) + (s["dishes"] or 0) or None
        near["bands"] = sorted(set(near["bands"]) | set(s["bands"]))
    return out


def bands_of(freqs_ghz: Iterable[float]) -> list[str]:
    out = set()
    for f in freqs_ghz:
        if 10.7 <= f < 15:
            out.add("Ku")
        elif 17.7 <= f < 31:
            out.add("Ka")
        elif 71 <= f < 87:
            out.add("E")
    return sorted(out)


def node(
    source: str,
    country: str,
    name: str,
    lat: float,
    lon: float,
    records: int,
    bands: list[str],
    dishes: int | None,
    precision_km: float,
    ref: str,
) -> dict:
    return {
        "source": source,
        "country": country,
        "name": name,
        "lat": round(lat, 5),
        "lon": round(lon, 5),
        "records": records,
        "bands": bands,
        "dishes": dishes,
        "precisionKm": precision_km,
        "ref": ref,
    }


def anatel(path: Path) -> list[dict]:
    """ANATEL individual earth stations held by Starlink Brazil; one row per station and frequency."""
    sites: dict[tuple, dict] = {}
    with path.open(encoding="utf-8-sig", errors="replace") as f:
        for r in csv.reader(f, delimiter=";"):
            if len(r) < 21 or "STARLINK" not in r[1].upper():
                continue
            try:
                lat, lon = float(r[7].replace(",", ".")), float(r[8].replace(",", "."))
            except ValueError:
                continue
            key = (round(lat, 3), round(lon, 3))
            s = sites.setdefault(
                key, node("ANATEL", "BR", f"{r[10]}, {r[11]}", lat, lon, 0, [], None, 0.05, f"estação terrena {r[3]}")
            )
            s["records"] += 1
            with contextlib.suppress(ValueError):
                s["bands"] = sorted(set(s["bands"]) | set(bands_of([float(r[18].replace(",", ".")) / 1000])))
    return merge(list(sites.values()))


def acma(d: Path) -> list[dict]:
    """ACMA: Starlink and SpaceX clients → their licences → device records → sites. Sites without a Ka or E-band
    frequency (the 2.2 GHz control stations) are left out."""

    def rows(name: str):
        with (d / name).open(encoding="latin-1") as f:
            yield from csv.DictReader(f)

    clients = {
        r["CLIENT_NO"]
        for r in rows("client.csv")
        if any(k in r["LICENCEE"].upper() for k in ("STARLINK", "SPACE EXPLORATION"))
    }
    lic = {r["LICENCE_NO"] for r in rows("licence.csv") if r["CLIENT_NO"] in clients}
    freq: dict[str, list[float]] = {}
    nlic: dict[str, set] = {}
    for r in rows("device_details.csv"):
        if r["LICENCE_NO"] in lic and r["SITE_ID"]:
            freq.setdefault(r["SITE_ID"], []).append(float(r["FREQUENCY"] or 0) / 1e9)
            nlic.setdefault(r["SITE_ID"], set()).add(r["LICENCE_NO"])
    out = []
    for r in rows("site.csv"):
        sid = r["SITE_ID"]
        if sid not in freq:
            continue
        b = bands_of(freq[sid])
        if not ({"Ka", "E"} & set(b)):
            continue
        name = re.sub(r"\s+", " ", r["NAME"]).strip()
        out.append(
            node(
                "ACMA",
                "AU",
                f"{name}, {r['STATE']}",
                float(r["LATITUDE"]),
                float(r["LONGITUDE"]),
                len(nlic[sid]),
                b,
                None,
                0.01,
                f"site {sid}",
            )
        )
    return merge(out)


ISED_FREQ, ISED_LOCATION, ISED_NAME, ISED_PROV, ISED_LAT, ISED_LON, ISED_LICENSEE = 1, 31, 32, 39, 40, 41, 54


def ised(path: Path) -> list[dict]:
    """ISED TAFL satellite records licensed to SpaceX Canada; the location text states the antenna count."""
    sites: dict[tuple, dict] = {}
    with path.open(encoding="utf-8-sig") as f:
        for r in csv.reader(f):
            if len(r) <= ISED_LICENSEE or r[ISED_LICENSEE] != "SpaceX Canada Corp.":
                continue
            lat, lon = float(r[ISED_LAT]), float(r[ISED_LON])
            m = re.search(r"(\d+)\s+antennas", r[ISED_LOCATION])
            name = re.sub(r"\s*\(Starlink Gateway\)", "", r[ISED_NAME] or r[ISED_LOCATION]).strip()
            key = (round(lat, 3), round(lon, 3))
            s = sites.setdefault(key, node("ISED", "CA", name, lat, lon, 0, [], None, 0.05, f"TAFL {r[2]}"))
            s["records"] += 1
            if m:
                s["dishes"] = max(s["dishes"] or 0, int(m.group(1)))
            s["bands"] = sorted(set(s["bands"]) | set(bands_of([float(r[ISED_FREQ]) / 1000])))
    return merge(list(sites.values()))


def ofcom(path: Path) -> list[dict]:
    """Ofcom WTR rows licensed to Starlink's UK companies, earth-station products only."""
    sites: dict[tuple, dict] = {}
    with path.open(encoding="utf-8-sig", errors="replace") as f:
        for r in csv.DictReader(f):
            if "STARLINK" not in (r["Licencee Company"] or "").upper() or "Satellite" not in r["Product Description"]:
                continue
            try:
                lat, lon = float(r["Latitude(Deg)"]), float(r["Longitude(Deg)"])
            except ValueError:
                continue
            key = (round(lat, 3), round(lon, 3))
            name = uk_name(lat, lon, r["NGR"] or "UK site")
            s = sites.setdefault(
                key, node("Ofcom", "GB", name, lat, lon, 0, [], None, 0.01, f"licence {r['Licence Number']}")
            )
            s["records"] += 1
            with contextlib.suppress(ValueError):
                s["bands"] = sorted(set(s["bands"]) | set(bands_of([float(r["Frequency (Hz)"]) / 1e9])))
    # a licence row without a frequency is the gateway licence itself; its assignments are Ka
    return [{**s, "bands": s["bands"] or ["Ka"]} for s in merge(list(sites.values()))]


def documented() -> list[dict]:
    return [node("regulator document", c, n, la, lo, 1, ["Ka"], None, 10.0, ref) for n, c, la, lo, ref in DOCUMENTED]


def to_nodes(sites: list[dict], osm_nodes: list[dict]) -> list[dict]:
    """The ground-node schema of `ground.json`, with the OSM sites each one supersedes."""
    out = []
    for i, s in enumerate(sites):
        sup = [o["id"] for o in osm_nodes if haversine_km((o["lat"], o["lon"]), (s["lat"], s["lon"])) <= SUPERSEDE_KM]
        out.append(
            {
                "id": f"reg-{s['source'].split()[0].lower()}-{s['country'].lower()}-{i}",
                "kind": "gateway",
                "operator": "SpaceX",
                "name": s["name"],
                "lat": s["lat"],
                "lon": s["lon"],
                "precisionKm": s["precisionKm"],
                "status": "licensed",
                "dishes": s["dishes"] or 0,
                "source": s["source"],
                "licence": LICENCES.get(s["source"], "cited regulator document (facts only)"),
                "country": s["country"],
                "bands": s["bands"],
                "reference": s["ref"],
                "records": s["records"],
                **({"supersedes": sup} if sup else {}),
            }
        )
    return out


def build(raw: Path, out_dir: Path) -> dict:
    sites = [
        *anatel(raw / "anatel" / "estacoes_terrenas_individuais.csv"),
        *acma(raw / "acma"),
        *ised(raw / "ised" / "TAFL_LTAF_Satellite.csv"),
        *ofcom(raw / "ofcom" / "WTR.csv"),
        *documented(),
    ]
    osm = json.loads((out_dir / "ground.json").read_text())["nodes"]
    nodes = to_nodes(sites, osm)
    by_country: dict[str, int] = {}
    for n in nodes:
        by_country[n["country"]] = by_country.get(n["country"], 0) + 1
    doc = {
        "version": 1,
        "builtAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "dataDate": datetime.now(UTC).date().isoformat(),
        "attribution": "ANATEL (CC BY 4.0); ACMA RRL; ISED (OGL – Canada); Ofcom WTR (OGL v3); regulator documents",
        "coverage": "Brazil, Australia, Canada and the UK from registers; Nigeria, Norway, Ireland, France, Japan from "
        "regulator documents at town precision; no community-reported site",
        "counts": {"nodes": len(nodes), "gateways": len(nodes), "unknown": 0, "byCountry": by_country},
        "nodes": nodes,
    }
    (out_dir / "ground-regulators.json").write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n")
    return doc["counts"]


if __name__ == "__main__":
    print(build(Path(sys.argv[1]), Path(__file__).resolve().parents[2] / "public" / "data"))
