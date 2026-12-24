"""Ground-network nodes from FCC earth-station filings (ADR-008's "next source"): every US site that SpaceX
(SpaceX Services, Inc.; Space Exploration Holdings, LLC; Starlink Services, LLC) or Kuiper Systems LLC (Amazon Leo)
has licensed or applied for, with the coordinates the applicant declared.

Source: the FCC International Bureau Filing System bulk database, BULK_URL, a US Government work (public domain).
It is a zip of pipe-delimited tables (records end with "|^|" CRLF; text fields may contain line breaks). We read:
  address.dat   address_key, address_name             -> which filings belong to which applicant
  main.dat      one row per filing (71 columns; the 1998 layout in ibfs.txt stops at 53): callsign, file_number,
                subsystem_code (SES = satellite earth station), status_code, last_action, date_filed, date_grant,
                date_expire, app_type_code (LIC/MOD/AMD/STA...), description, address_key
  site.dat      the site of a licence filing: site_id, site_description, city, state, DMS lat/lon (NAD83)
  earth_sta.dat the site of a special-temporary-authority filing: city, state, DMS lat/lon
  anten.dat     antennas per site: diameter (m), quantity
The FCC stopped refreshing this file on 2026-07-15 when IBFS was replaced by ICFS, whose bulk export is not reachable
without a browser; dataDate in the output is the file's date, not today's.

What the data can say: that a filing exists, what it asked for, whether the FCC granted it, and where the applicant
said the station is. It cannot say that anything was built or is in service; that needs imagery. A granted
Special Temporary Authority is an FCC grant but not a licence, so it gets its own status ("sta") rather than passing
as "licensed", and only while it has not lapsed. Filings for the same call sign, or for sites within CLUSTER_KM of each other, become one node.

Run:  uv run python -m starthread_pipeline.ground_fcc ../public/data/ground-fcc.json [../raw/fcc/IBFS.zip]
"""

from __future__ import annotations

import json
import math
import re
import sys
import time
import urllib.request
import zipfile
from collections import defaultdict
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path

BULK_URL = "ftp://ftp.fcc.gov/pub/Bureaus/International/databases/IBFS.zip"
USER_AGENT = "starthread/0.1 (open-source Starlink explorer; FCC earth-station build)"
TABLES = ("address.dat", "main.dat", "site.dat", "earth_sta.dat", "anten.dat", "freq.dat")
MAIN_WIDTH = 71  # columns in the live main.dat; wider rows carry a stray "|" inside a text field before address_key
CLUSTER_KM = 0.5
VERSION = 1
OPERATORS = (
    ("SpaceX", re.compile(r"SpaceX Services|Space Exploration Holdings|Starlink Services", re.I)),
    ("Amazon Leo", re.compile(r"Kuiper Systems", re.I)),
)
LICENCE_TYPES = {"LIC", "MOD", "AMD", "RWL", "REG", "LFS", "MFS", "AFS"}
GRANTED = {"GRA", "D/G", "DFG", "DSG"}  # grant of authority, incl. granted in part
CLOSED = {"WTD", "D/A", "DDA", "DIS", "DEN", "DNV", "RNA", "SUR", "RVC", "UNG", "DSC"}
RANK = {"licensed": 0, "sta": 1, "filed": 2, "closed": 3}
STA_MAX_DAYS = 180
GATEWAY_RE = re.compile(r"gateway|\bgw\b|\bgsn\b", re.I)
CALLSIGN_RE = re.compile(r"\bE\d{6}\b")

# Column indexes (0-based) in the tables we read.
M_CALLSIGN, M_FILE, M_SUBSYS, M_STATUS, M_ACTION = 2, 3, 4, 5, 7
M_FILED, M_GRANT, M_EXPIRE, M_APP, M_DESC, M_ADDR = 10, 12, 17, 25, 40, 41
S_KEY, S_FILING, S_ID, S_DESC, S_CITY, S_STATE, S_LAT = 0, 1, 2, 3, 7, 9, 13
E_FILING, E_CITY, E_STATE, E_LAT = 0, 3, 4, 5
A_KEY, A_SITE, A_DIAMETER, A_QUANTITY = 0, 2, 3, 14
F_ANTENNA, F_LOW_MHZ, F_HIGH_MHZ, F_DIRECTION = 1, 6, 7, 8


@dataclass
class Filing:
    key: str
    file_number: str
    callsign: str
    operator: str
    app_type: str
    outcome: str
    filed: str | None
    granted: str | None
    text: str


@dataclass
class Placement:
    filing: Filing
    lat: float
    lon: float
    name: str
    text: str
    antennas: list[dict] = field(default_factory=list)
    frequencies: list[dict] = field(default_factory=list)

    def rank(self) -> tuple[int, int]:
        """Best outcome first, then the newest filing (an amendment supersedes the coordinates it amends)."""
        return (RANK[self.filing.outcome], -int(self.filing.filed.replace("-", "")) if self.filing.filed else 0)


@dataclass
class Site:
    placements: list[Placement]
    filings: dict[str, Filing]

    @property
    def primary(self) -> Placement:
        return min(self.placements, key=Placement.rank)


def _haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    r = 6371.0088
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def split_records(text: str) -> Iterator[list[str]]:
    """IBFS records end with '|^|' and a line break; fields may contain line breaks, so never split on lines."""
    for rec in text.split("|^|"):
        rec = rec.lstrip("\r\n")
        if rec.strip():
            yield rec.split("|")


def fetch_bulk(cache: Path) -> Path:
    """One download of the bulk file into the gitignored cache; never re-fetched while the cache exists."""
    if cache.exists():
        return cache
    cache.parent.mkdir(parents=True, exist_ok=True)
    print(f"downloading {BULK_URL} -> {cache}", file=sys.stderr)
    req = urllib.request.Request(BULK_URL, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=600) as res, open(cache, "wb") as f:
        while chunk := res.read(1 << 20):
            f.write(chunk)
    return cache


def load_tables(path: Path) -> tuple[dict[str, list[list[str]]], str]:
    """Read TABLES from the bulk zip (or a directory of .dat files); returns rows per table and the data date."""
    tables: dict[str, list[list[str]]] = {}
    if path.is_dir():
        for name in TABLES:
            f = path / name
            tables[name] = list(split_records(f.read_text(encoding="latin-1"))) if f.exists() else []
        stamp = max((path / name).stat().st_mtime for name in TABLES if (path / name).exists())
        data_date = datetime.fromtimestamp(stamp, UTC).date().isoformat()
    else:
        with zipfile.ZipFile(path) as z:
            for name in TABLES:
                tables[name] = list(split_records(z.read(name).decode("latin-1")))
            data_date = max(datetime(*z.getinfo(name).date_time[:3], tzinfo=UTC) for name in TABLES).date().isoformat()
    return tables, data_date


def dms_to_decimal(deg: str, minutes: str, seconds: str, hemi: str) -> float | None:
    """IBFS stores unsigned degrees/minutes/seconds plus a hemisphere letter; all-zero means 'not given'."""
    try:
        d, m, s = float(deg or 0), float(minutes or 0), float(seconds or 0)
    except ValueError:
        return None
    h = hemi.strip().upper()
    if h not in ("N", "S", "E", "W") or (d == 0 and m == 0 and s == 0):
        return None
    value = d + m / 60 + s / 3600
    if value > (90 if h in "NS" else 180):
        return None
    return -value if h in ("S", "W") else value


def parse_date(raw: str) -> str | None:
    """'Jun  5 2025  6:41:51:053PM' -> '2025-06-05'."""
    parts = raw.split()
    if len(parts) < 3:
        return None
    try:
        return datetime.strptime(" ".join(parts[:3]), "%b %d %Y").date().isoformat()
    except ValueError:
        return None


def applicant_operator(name: str) -> str | None:
    for operator, pattern in OPERATORS:
        if pattern.search(name):
            return operator
    return None


def filing_outcome(
    app_type: str, last_action: str, status_code: str, expires: str | None, granted: str | None, data_date: str
) -> str:
    """licensed: a licence-type filing granted; sta: a special temporary authority granted and not yet lapsed;
    filed: still pending; closed: dismissed, denied, withdrawn, surrendered, blocked or past its expiry date.
    An STA with no expiry on file lapses STA_MAX_DAYS after grant (47 CFR 25.120(b): 60 days, 180 days at most)."""
    action = last_action.strip()
    if action in CLOSED or status_code.strip() == "BLOK" or (expires is not None and expires < data_date):
        return "closed"
    if action not in GRANTED:
        return "filed"
    if app_type in LICENCE_TYPES:
        return "licensed"
    if expires is None and (granted is None or _days_between(granted, data_date) > STA_MAX_DAYS):
        return "closed"
    return "sta"


def _days_between(earlier: str, later: str) -> int:
    return (date.fromisoformat(later) - date.fromisoformat(earlier)).days


def read_filings(tables: dict[str, list[list[str]]], data_date: str) -> dict[str, Filing]:
    """SES filings whose applicant is one of OPERATORS, keyed by filing_key."""
    operators = {}
    for row in tables["address.dat"]:
        if len(row) > 2 and (op := applicant_operator(row[2])):
            operators[row[0].strip()] = op
    filings: dict[str, Filing] = {}
    for row in tables["main.dat"]:
        if len(row) < MAIN_WIDTH or row[M_SUBSYS] != "SES":
            continue
        shift = len(row) - MAIN_WIDTH
        operator = operators.get(row[M_ADDR + shift].strip())
        if not operator:
            continue
        desc = " ".join(row[M_DESC : M_DESC + shift + 1])
        callsign = row[M_CALLSIGN].strip() or next(iter(CALLSIGN_RE.findall(desc)), "")
        expires, granted = parse_date(row[M_EXPIRE]), parse_date(row[M_GRANT])
        filings[row[0].strip()] = Filing(
            key=row[0].strip(),
            file_number=row[M_FILE].strip(),
            callsign=callsign,
            operator=operator,
            app_type=row[M_APP].strip(),
            outcome=filing_outcome(row[M_APP].strip(), row[M_ACTION], row[M_STATUS], expires, granted, data_date),
            filed=parse_date(row[M_FILED]),
            granted=granted,
            text=re.sub(r"\s+", " ", desc).strip(),
        )
    return filings


def _clean(*parts: str) -> str:
    return re.sub(r"\s+", " ", " ".join(p for p in parts if p)).strip(" ,")


def _site_name(site_id: str, description: str, city: str, state: str) -> str:
    """The applicant's own site label when it is a label, else the city; IBFS often fills site_id with '1' and
    truncates site_id at 20 characters, in which case the longer site_description is the better name."""
    if len(site_id.strip()) >= 20 and len(description.strip()) > 2:
        site_id, description = description, site_id
    for candidate in (site_id, description):
        c = _clean(candidate)
        if len(c) > 2 and not c.isdigit():
            return c
    return ", ".join(x for x in (_clean(city), _clean(state)) if x) or "Unnamed site"


# The satellite bands a gateway can file, by the edges the ITU allocations give them (GHz). Anything else is "other".
BANDS = (
    ("Ku", 10.7, 14.5),
    ("Ka", 17.3, 21.2),
    ("Ka", 27.0, 31.0),
    ("V", 37.5, 51.4),
    ("E", 71.0, 86.0),
    ("W", 92.0, 114.25),
)


def band_of(low_ghz: float, high_ghz: float) -> str:
    """The band a filed range sits in: the band containing its midpoint."""
    mid = (low_ghz + high_ghz) / 2
    return next((name for name, lo, hi in BANDS if lo <= mid <= hi), "other")


def read_frequencies(tables: dict[str, list[list[str]]]) -> dict[str, list[dict]]:
    """Per site key, the filed frequency ranges (freq.dat rows link to antennas, antennas to sites), merged and sorted:
    band, direction (up = transmit from the gateway, down = receive) and the range in GHz."""
    site_of = {row[A_KEY].strip(): row[A_SITE].strip() for row in tables["anten.dat"] if len(row) > A_SITE}
    ranges: dict[str, set[tuple[str, str, float, float]]] = defaultdict(set)
    for row in tables.get("freq.dat", []):
        if len(row) <= F_DIRECTION:
            continue
        site = site_of.get(row[F_ANTENNA].strip())
        try:
            lo, hi = float(row[F_LOW_MHZ]) / 1000, float(row[F_HIGH_MHZ]) / 1000
        except ValueError:
            continue
        if not site or hi <= 0:
            continue
        direction = {"T": "up", "R": "down"}.get(row[F_DIRECTION].strip(), "both")
        ranges[site].add((band_of(lo, hi), direction, round(lo, 3), round(hi, 3)))
    return {
        site: [
            {"band": b, "direction": d, "lowGHz": lo, "highGHz": hi}
            for b, d, lo, hi in sorted(rs, key=lambda r: (r[2], r[1]))
        ]
        for site, rs in ranges.items()
    }


def read_placements(tables: dict[str, list[list[str]]], filings: dict[str, Filing]) -> list[Placement]:
    """One placement per coordinate the filings declare: site.dat for licences, earth_sta.dat for STAs."""
    antennas: dict[str, list[dict]] = defaultdict(list)
    for row in tables["anten.dat"]:
        if len(row) > A_QUANTITY and row[A_DIAMETER].strip():
            try:
                diameter, count = float(row[A_DIAMETER]), int(float(row[A_QUANTITY] or 0))
            except ValueError:
                continue
            if diameter > 0 and count > 0:
                antennas[row[A_SITE].strip()].append({"count": count, "diameterM": round(diameter, 2)})
    frequencies = read_frequencies(tables)
    out: list[Placement] = []
    for row in tables["site.dat"]:
        filing = filings.get(row[S_FILING].strip()) if len(row) > S_LAT + 7 else None
        if filing is None:
            continue
        lat, lon = dms_to_decimal(*row[S_LAT : S_LAT + 4]), dms_to_decimal(*row[S_LAT + 4 : S_LAT + 8])
        if lat is None or lon is None:
            continue
        name = _site_name(row[S_ID], row[S_DESC], row[S_CITY], row[S_STATE])
        out.append(
            Placement(
                filing,
                lat,
                lon,
                name,
                _clean(row[S_ID], row[S_DESC]),
                antennas.get(row[S_KEY].strip(), []),
                frequencies.get(row[S_KEY].strip(), []),
            )
        )
    for row in tables["earth_sta.dat"]:
        filing = filings.get(row[E_FILING].strip()) if len(row) > E_LAT + 7 else None
        if filing is None:
            continue
        lat, lon = dms_to_decimal(*row[E_LAT : E_LAT + 4]), dms_to_decimal(*row[E_LAT + 4 : E_LAT + 8])
        if lat is None or lon is None:
            continue
        out.append(Placement(filing, lat, lon, _site_name("", "", row[E_CITY], row[E_STATE]), ""))
    return out


def _cluster_placements(placements: list[Placement]) -> list[Site]:
    by_callsign: dict[str, list[Placement]] = defaultdict(list)
    candidates: list[list[Placement]] = []
    for p in placements:
        if p.filing.callsign:
            by_callsign[p.filing.callsign].append(p)
        else:
            candidates.append([p])
    candidates.extend(by_callsign.values())
    candidates.sort(key=lambda ps: min(p.rank() for p in ps))
    sites: list[Site] = []
    for ps in candidates:
        head = min(ps, key=Placement.rank)
        for site in sites:
            if _haversine_km((head.lat, head.lon), (site.primary.lat, site.primary.lon)) <= CLUSTER_KM:
                site.placements.extend(ps)
                break
        else:
            sites.append(Site(list(ps), {}))
    return sites


def group_sites(filings: dict[str, Filing], placements: list[Placement]) -> tuple[list[Site], list[Filing]]:
    """Same call sign -> one candidate; candidates within CLUSTER_KM of each other -> one site (greedy, best filing
    first). Filings with no coordinates join the site that already carries their call sign; the rest are unplaced."""
    sites = _cluster_placements(placements)
    callsign_site: dict[str, Site] = {}
    for site in sites:
        for p in site.placements:
            site.filings[p.filing.key] = p.filing
            if p.filing.callsign:
                callsign_site.setdefault(p.filing.callsign, site)
    placed = {key for site in sites for key in site.filings}
    unplaced = []
    for f in filings.values():
        if f.key in placed:
            continue
        if f.callsign in callsign_site:
            callsign_site[f.callsign].filings[f.key] = f
        else:
            unplaced.append(f)
    return sites, unplaced


def site_node(site: Site, data_date: str) -> dict | None:
    """One output node per site, or None when every filing is closed (nothing is currently asked or granted)."""
    filings = sorted(site.filings.values(), key=lambda f: (RANK[f.outcome], f.filed or ""))
    status = filings[0].outcome
    if status == "closed":
        return None
    primary = site.primary
    text = " ".join([p.text for p in site.placements] + [f.text for f in filings])
    grants = [f.granted for f in filings if f.outcome == status and f.granted]
    antennas = next((p.antennas for p in sorted(site.placements, key=Placement.rank) if p.antennas), [])
    frequencies = next((p.frequencies for p in sorted(site.placements, key=Placement.rank) if p.frequencies), [])
    node = {
        "id": f"fcc-{primary.filing.callsign or primary.filing.file_number}",
        "kind": "gateway" if GATEWAY_RE.search(text) else "unknown",
        "operator": primary.filing.operator,
        "name": primary.name,
        "lat": round(primary.lat, 5),
        "lon": round(primary.lon, 5),
        "precisionKm": 0.01,
        "status": status,
        "source": "FCC IBFS",
        "licence": "US Government work (public domain)",
        "fileNumber": primary.filing.file_number,
        "callSign": primary.filing.callsign or None,
        "fileNumbers": sorted({f.file_number for f in filings}),
        "callSigns": sorted({f.callsign for f in filings if f.callsign}),
        "filedDate": min((f.filed for f in filings if f.filed), default=None),
        "grantedDate": max(grants, default=None),
        "antennas": antennas,
        "bands": sorted({f["band"] for f in frequencies}),
        "frequencies": frequencies,
        "lastSeen": data_date,
    }
    return node


def build(tables: dict[str, list[list[str]]], data_date: str) -> dict:
    filings = read_filings(tables, data_date)
    placements = read_placements(tables, filings)
    sites, unplaced = group_sites(filings, placements)
    nodes = [n for n in (site_node(s, data_date) for s in sites) if n]
    nodes.sort(key=lambda n: (n["operator"], RANK[n["status"]], n["name"]))
    by_operator = {
        op: {s: sum(1 for n in nodes if n["operator"] == op and n["status"] == s) for s in ("licensed", "sta", "filed")}
        for op, _ in OPERATORS
    }
    return {
        "version": VERSION,
        "builtAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "dataDate": data_date,
        "source": "FCC International Bureau Filing System bulk database (IBFS.zip): tables main, site, earth_sta, anten, freq, address; satellite earth station (SES) filings by SpaceX Services, Space Exploration Holdings, Starlink Services and Kuiper Systems",
        "fetchedFrom": BULK_URL,
        "attribution": "Federal Communications Commission, IBFS. US Government work, public domain. Coordinates are the applicant's declared site (NAD83, to the arc-second); 'licensed' is a granted licence, 'sta' a granted special temporary authority, 'filed' a pending application.",
        "coverage": "US only; FCC filings are intent or licence, not proof a site is built or operational. IBFS stopped updating on its dataDate when the FCC moved to ICFS.",
        "counts": {
            "filings": len(filings),
            "placements": len(placements),
            "nodes": len(nodes),
            "gateways": sum(1 for n in nodes if n["kind"] == "gateway"),
            "unknown": sum(1 for n in nodes if n["kind"] == "unknown"),
            "byOperator": by_operator,
            "closedSites": len(sites) - len(nodes),
            "unplacedFilings": len(unplaced),
        },
        "nodes": nodes,
    }


def main(out_path: str, cache_path: str) -> int:
    t0 = time.time()
    tables, data_date = load_tables(fetch_bulk(Path(cache_path)))
    doc = build(tables, data_date)
    with open(out_path, "w") as f:
        json.dump(doc, f, indent=1)
    print(json.dumps({**doc["counts"], "dataDate": data_date, "seconds": round(time.time() - t0, 1), "out": out_path}))
    return 0


if __name__ == "__main__":
    sys.exit(
        main(
            sys.argv[1] if len(sys.argv) > 1 else "../public/data/ground-fcc.json",
            sys.argv[2] if len(sys.argv) > 2 else "../raw/fcc/IBFS.zip",
        )
    )
