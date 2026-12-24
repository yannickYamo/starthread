"""Whole-country H3 cell sets with population: public/data/countries/<ISO3>.json holds every resolution-5 cell of one
country with its centre and population, so the browser can run a capacity simulation over a whole country (the scale
of Mike Puchol's 2022 starlink.sx simulator, which ran on every res-5 cell of a country) without a backend.

Borders: Natural Earth 1:10m Admin 0 - Countries (public domain), one zip cached in raw/naturalearth/. A country is
the features whose ISO_A3 equals the code; when none does (Natural Earth writes "-99" for France, Norway and a few
others), the features whose ADM0_A3 equals it. Natural Earth draws a country's overseas departments inside its own
feature when they are integral parts of it (France's feature includes French Guiana, Guadeloupe, Martinique, Réunion
and Mayotte; the United States' includes Alaska and Hawaii), so those are in; dependencies with their own feature
(Puerto Rico, New Caledonia, the Channel Islands) are not.

Cells: a cell belongs to the country when its centre lies inside one of the country's polygons and outside that
polygon's holes (h3 polygon_to_cells, centre containment). Rings that cross the antimeridian are unwrapped and cut at
±180° before the fill, so a polygon spanning 179°E-179°W covers two degrees, not the other 358. A polygon part too
small to hold any cell centre (a small island or exclave) still contributes the one cell containing its
representative point (the midpoint of the widest interior run along the part's middle latitude), so no inhabited
island is silently dropped; such a cell may already belong to another part, in which case nothing changes.

Population: GHSL GHS-POP R2023A, epoch 2025, 30 arc-second tiles (CC BY 4.0; see ghsl.py), aggregated exactly as the
regions are (demand.py): every pixel is a count assigned to the res-5 cell containing its centre, and a cell's
population is the sum of its pixels, rounded to whole people. A border cell therefore also counts the pixels of the
neighbouring country that fall inside it, and loses the pixels of this country whose cell centre lies abroad; the two
roughly cancel along a land border, but along a coast the pixels in cells centred at sea are lost with nothing to
offset them (against the pixels inside the polygons, the 2026 builds hold 6.6 % less for the United Kingdom, 3.9 %
for Brazil, 3.0 % for France and 2.9 % for Kenya, and 6.5 % more for Rwanda, whose border cells take in Goma and
Bukavu). Each GHSL tile is read once, over the box of the cells that touch
it, so no pixel is counted twice across a tile seam or across the antimeridian.

Surround (the competition a one-country run leaves out): the land of every other country within SURROUND_KM of the
country, as res-5 cells with population, in <ISO3>.surround.json. SURROUND_KM is one satellite footprint (a 550 km
satellite seen at 25° covers about 940 km of ground radius), so a satellite that could serve the country's border also
sees the neighbours' people and has them to serve; the sea holds no cells, so a satellite over open water still has
only the coast. Distance is counted in grid rings out from the country's edge cells (ring spacing √3 × the res-5 mean
edge, about 17.1 km), which matches great-circle distance to within the hexagons' shape, a few percent. A surround cell
is a cell whose centre lies inside another Natural Earth feature, by the same centre rule as the country itself.

Output is columnar and compact (no boundaries: the browser derives them with h3-js); index.json lists every built
country with a camera centre (the representative point of its largest polygon part) and a bounding box whose lonMin
is greater than lonMax when the country crosses the antimeridian.

Run:  uv run python -m starthread_pipeline.countries USA KEN BRA FRA RWA GBR    (each also writes its surround)
"""

from __future__ import annotations

import argparse
import io
import itertools
import json
import math
import sys
import time
import urllib.request
import zipfile
from collections.abc import Callable, Iterable
from datetime import UTC, datetime
from pathlib import Path

import h3
import numpy as np
import shapefile

from starthread_pipeline import ghsl
from starthread_pipeline.demand import _tile_window, aggregate_pixels

VERSION = 1
RESOLUTION = 5
ROOT = Path(__file__).resolve().parents[2]
NE_URL = "https://naciscdn.org/naturalearth/10m/cultural/ne_10m_admin_0_countries.zip"
NE_STEM = "ne_10m_admin_0_countries"
USER_AGENT = "starthread/0.1 (open-source Starlink explorer; country build)"
SURROUND_KM = 1000.0
POPULATION_SOURCE = "GHSL GHS-POP R2023A, epoch 2025 (CC BY 4.0), European Commission JRC"

Ring = list[tuple[float, float]]  # (lon, lat) vertices, GeoJSON order
Polygon = tuple[Ring, list[Ring]]  # (outer ring, holes)
Window = tuple[np.ndarray, ghsl.Transform]
TileReader = Callable[[int, int, tuple[float, float, float, float]], Window | None]


# ---- borders -------------------------------------------------------------------------------------------------------


def fetch_borders(cache_dir: Path) -> Path:
    """The Natural Earth countries zip, downloaded once into cache_dir."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    path = cache_dir / f"{NE_STEM}.zip"
    if not path.exists():
        req = urllib.request.Request(NE_URL, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=300) as res:
            path.write_bytes(res.read())
        print(f"fetched {NE_URL}", file=sys.stderr)
    return path


def read_borders(zip_path: Path) -> tuple[str | None, list[dict]]:
    """(Natural Earth version, features) from the zip; each feature is its attributes plus `geometry` (GeoJSON-like,
    from pyshp, which sorts rings into outers and holes by winding)."""
    with zipfile.ZipFile(zip_path) as z:
        names = z.namelist()

        def member(ext: str) -> io.BytesIO:
            return io.BytesIO(z.read(next(n for n in names if n.lower().endswith(ext))))

        version_file = next((n for n in names if n.endswith(".VERSION.txt")), None)
        version = z.read(version_file).decode().strip() if version_file else None
        reader = shapefile.Reader(shp=member(".shp"), shx=member(".shx"), dbf=member(".dbf"), encoding="utf-8")
        features = []
        for rec, shp in zip(reader.records(), reader.shapes(), strict=True):
            features.append({**rec.as_dict(), "geometry": shp.__geo_interface__})
    return version, features


def select_country(features: list[dict], iso3: str) -> tuple[str, list[Polygon]]:
    """(name, polygons) of the features whose ISO_A3 is iso3, or failing that whose ADM0_A3 is."""
    iso3 = iso3.upper()
    chosen = [f for f in features if f.get("ISO_A3") == iso3] or [f for f in features if f.get("ADM0_A3") == iso3]
    if not chosen:
        raise KeyError(f"no Natural Earth feature has ISO_A3 or ADM0_A3 {iso3}")
    polygons: list[Polygon] = []
    for f in chosen:
        polygons.extend(geometry_polygons(f["geometry"]))
    return chosen[0].get("ADMIN") or chosen[0].get("NAME") or iso3, polygons


def geometry_polygons(geom: dict) -> list[Polygon]:
    """Polygon or MultiPolygon (GeoJSON-like) as a list of (outer, holes) with (lon, lat) tuples."""
    if geom["type"] == "Polygon":
        parts = [geom["coordinates"]]
    elif geom["type"] == "MultiPolygon":
        parts = geom["coordinates"]
    else:
        raise ValueError(f"not a polygon geometry: {geom['type']}")
    return [([(x, y) for x, y, *_ in rings[0]], [[(x, y) for x, y, *_ in r] for r in rings[1:]]) for rings in parts]


# ---- antimeridian --------------------------------------------------------------------------------------------------


def _unwrap(ring: Ring, near: float | None = None) -> Ring:
    """The ring with longitudes made continuous (a step over ±180° becomes a step across it), first vertex shifted to
    within 180° of `near`."""
    if not ring:
        return []
    x0 = ring[0][0]
    if near is not None:
        x0 += 360.0 * round((near - x0) / 360.0)
    out = [(x0, ring[0][1])]
    for x, y in ring[1:]:
        px = out[-1][0]
        d = (x - px + 180.0) % 360.0 - 180.0
        out.append((px + d, y))
    return out


def _clip(ring: Ring, lo: float, hi: float) -> Ring:
    """Sutherland-Hodgman clip of a ring to lo <= lon <= hi (latitude interpolated linearly in longitude)."""

    def side(pts: Ring, inside: Callable[[float], bool], edge: float) -> Ring:
        res: Ring = []
        n = len(pts)
        for i in range(n):
            (x1, y1), (x2, y2) = pts[i - 1], pts[i]
            in1, in2 = inside(x1), inside(x2)
            if in2:
                if not in1:
                    res.append((edge, y1 + (y2 - y1) * (edge - x1) / (x2 - x1)))
                res.append((x2, y2))
            elif in1:
                res.append((edge, y1 + (y2 - y1) * (edge - x1) / (x2 - x1)))
        return res

    pts = ring[:-1] if len(ring) > 1 and ring[0] == ring[-1] else list(ring)
    pts = side(pts, lambda x: x >= lo, lo)
    if pts:
        pts = side(pts, lambda x: x <= hi, hi)
    return pts


def crosses_antimeridian(ring: Ring) -> bool:
    return any(abs(b[0] - a[0]) > 180.0 for a, b in itertools.pairwise(ring))


def split_antimeridian(poly: Polygon) -> list[Polygon]:
    """The polygon cut at ±180° into pieces that each stay within [-180, 180] without a long-edge wrap. Polygons that
    do not cross are returned unchanged."""
    outer, holes = poly
    if not crosses_antimeridian(outer) and not any(crosses_antimeridian(h) for h in holes):
        return [poly]
    u_outer = _unwrap(outer)
    u_holes = [_unwrap(h, near=u_outer[0][0]) for h in holes]
    xs = [x for x, _ in u_outer]
    pieces: list[Polygon] = []
    for k in range(math.floor((min(xs) + 180.0) / 360.0), math.floor((max(xs) + 180.0) / 360.0) + 1):
        lo, hi, shift = -180.0 + 360.0 * k, 180.0 + 360.0 * k, -360.0 * k
        o = _clip(u_outer, lo, hi)
        if len(o) < 3:
            continue
        hs = [c for c in (_clip(h, lo, hi) for h in u_holes) if len(c) >= 3]
        pieces.append(([(x + shift, y) for x, y in o], [[(x + shift, y) for x, y in h] for h in hs]))
    return pieces


# ---- cells ---------------------------------------------------------------------------------------------------------


def _h3_poly(poly: Polygon) -> h3.LatLngPoly:
    outer, holes = poly
    return h3.LatLngPoly([(y, x) for x, y in outer], *[[(y, x) for x, y in h] for h in holes])


def representative_point(poly: Polygon) -> tuple[float, float]:
    """(lat, lon) of a point inside the polygon: along the middle latitude of its (unwrapped) outer ring, the midpoint
    of the widest run that is inside the outer ring and outside every hole."""
    outer = _unwrap(poly[0])
    rings = [outer] + [_unwrap(h, near=outer[0][0]) for h in poly[1]]
    ys = [y for _, y in outer]
    y = (min(ys) + max(ys)) / 2.0 + 1e-9  # off any vertex latitude, so the half-open rule below never double-counts
    xs: list[float] = []
    for ring in rings:
        for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1], strict=True):
            if (y1 > y) != (y2 > y):
                xs.append(x1 + (x2 - x1) * (y - y1) / (y2 - y1))
    xs.sort()
    runs = [(xs[i], xs[i + 1]) for i in range(0, len(xs) - 1, 2)]
    if not runs:  # degenerate (zero-height) ring: fall back to the vertex mean
        return sum(ys) / len(ys), _wrap(sum(x for x, _ in outer) / len(outer))
    a, b = max(runs, key=lambda r: r[1] - r[0])
    return y, _wrap((a + b) / 2.0)


def _wrap(lon: float) -> float:
    return (lon + 180.0) % 360.0 - 180.0


def country_cells(polygons: Iterable[Polygon], res: int = RESOLUTION) -> tuple[set[str], int]:
    """(cells, rescued parts): every cell whose centre lies inside a polygon, plus, for each polygon that holds no
    cell centre, the cell containing its representative point."""
    cells: set[str] = set()
    rescued = 0
    for poly in polygons:
        part: set[str] = set()
        for piece in split_antimeridian(poly):
            part.update(h3.polygon_to_cells(_h3_poly(piece), res))
        if not part:
            part.add(h3.latlng_to_cell(*representative_point(poly), res))
            rescued += 1
        cells |= part
    return cells, rescued


def polygon_area_km2(poly: Polygon) -> float:
    """Approximate area (shoelace on an equirectangular projection at the ring's mean latitude)."""

    def ring_area(ring: Ring) -> float:
        if len(ring) < 3:
            return 0.0
        lat = math.radians(sum(y for _, y in ring) / len(ring))
        k = 111.32
        pts = [(x * k * math.cos(lat), y * k) for x, y in ring]
        return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1], strict=True))) / 2

    outer = _unwrap(poly[0])
    return ring_area(outer) - sum(ring_area(_unwrap(h, near=outer[0][0])) for h in poly[1])


# ---- population ----------------------------------------------------------------------------------------------------


def _cell_boxes(cell: str) -> list[tuple[float, float, float, float]]:
    """(lat_min, lat_max, lon_min, lon_max) boxes covering the cell, split at ±180°, plus the copy shifted by -360°
    for any part east of the GHSL grid's last column (the grid starts at -180.008°, so the last 0.008° east of
    179.992° is stored at the west edge of column 1)."""
    pts = h3.cell_to_boundary(cell)
    lats = [la for la, _ in pts]
    lons = [lo for _, lo in pts]
    la0, la1 = min(lats), max(lats)
    if max(lons) - min(lons) > 180.0:
        east = [lo for lo in lons if lo > 0]
        west = [lo for lo in lons if lo <= 0]
        boxes = [(la0, la1, min(east), 180.0), (la0, la1, -180.0, max(west))]
    else:
        boxes = [(la0, la1, min(lons), max(lons))]
    edge = ghsl.GRID_LON0 + 360.0
    for b in list(boxes):
        if b[3] > edge:
            boxes.append((b[0], b[1], max(b[2], edge) - 360.0, b[3] - 360.0))
    return boxes


def tile_boxes(cells: Iterable[str]) -> dict[tuple[int, int], tuple[float, float, float, float]]:
    """For each GHSL tile touched by any cell, the box (lat_min, lat_max, lon_min, lon_max) of the cells touching it."""
    out: dict[tuple[int, int], list[float]] = {}
    for cell in cells:
        for la0, la1, lo0, lo1 in _cell_boxes(cell):
            r0, c0 = ghsl.tile_index(la1, lo0)
            r1, c1 = ghsl.tile_index(la0, lo1)
            for r in range(max(r0, 1), min(r1, ghsl.ROWS) + 1):
                for c in range(max(c0, 1), min(c1, ghsl.COLS) + 1):
                    b = out.get((r, c))
                    if b is None:
                        out[(r, c)] = [la0, la1, lo0, lo1]
                    else:
                        b[0], b[1], b[2], b[3] = min(b[0], la0), max(b[1], la1), min(b[2], lo0), max(b[3], lo1)
    return {k: (v[0], v[1], v[2], v[3]) for k, v in sorted(out.items())}


def ghsl_reader(cache_dir: Path) -> TileReader:
    """A TileReader over the cached GHSL tiles: the window of tile (row, col) covering the box, None for open ocean."""

    def read(row: int, col: int, box: tuple[float, float, float, float]) -> Window | None:
        doc = ghsl.fetch_tile(row, col, cache_dir)
        return None if doc is None else _tile_window(doc, box)

    return read


def country_population(
    cells: set[str], read: TileReader, *, progress: bool = False
) -> tuple[dict[str, float], list[str], list[str]]:
    """Population per cell, summed tile by tile (each tile's window is clipped to that tile, so a pixel is read once);
    also the tile names used and missing."""
    totals: dict[str, float] = dict.fromkeys(cells, 0.0)
    used, missing = [], []
    boxes = tile_boxes(cells)
    t0 = time.time()
    for i, ((row, col), box) in enumerate(boxes.items(), 1):
        got = read(row, col, box)
        if got is None:
            missing.append(ghsl.tile_name(row, col))
        else:
            used.append(ghsl.tile_name(row, col))
            window, transform = got
            for cell, pop in aggregate_pixels(window, transform, cells).items():
                if pop:
                    totals[cell] += pop
        if progress:
            print(
                f"  tile {ghsl.tile_name(row, col)} ({i}/{len(boxes)}) {'ocean' if got is None else 'read'}"
                f" {time.time() - t0:.0f}s",
                file=sys.stderr,
            )
    return totals, used, missing


# ---- documents -----------------------------------------------------------------------------------------------------


def lon_extent(lons: Iterable[float]) -> tuple[float, float]:
    """(west, east) of the shortest longitude interval holding every value; west > east when it crosses ±180°."""
    xs = sorted(set(lons))
    if len(xs) == 1:
        return xs[0], xs[0]
    gaps = [(xs[i + 1] - xs[i], i) for i in range(len(xs) - 1)] + [(xs[0] + 360.0 - xs[-1], len(xs) - 1)]
    _, i = max(gaps)
    return xs[(i + 1) % len(xs)], xs[i]


def build(
    iso3: str,
    name: str,
    cells: set[str],
    population: dict[str, float],
    *,
    centre: tuple[float, float],
    borders_version: str | None,
    rescued_parts: int = 0,
    tiles: tuple[list[str], list[str]] = ([], []),
) -> dict:
    """The country document: header with provenance and rules, then the cell columns (sorted by H3 index)."""
    order = sorted(cells)
    lat, lon, pop = [], [], []
    for c in order:
        la, lo = h3.cell_to_latlng(c)
        lat.append(round(la, 4))
        lon.append(round(lo, 4))
        pop.append(round(population.get(c, 0.0)))
    bbox_lats = [la for c in order for la, _ in h3.cell_to_boundary(c)]
    west, east = lon_extent(lo for c in order for _, lo in h3.cell_to_boundary(c))
    version = f" v{borders_version}" if borders_version else ""
    return {
        "version": VERSION,
        "iso3": iso3,
        "name": name,
        "resolution": RESOLUTION,
        "builtAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "sources": {
            "borders": f"Natural Earth 1:10m Admin 0 – Countries{version} (public domain)",
            "population": POPULATION_SOURCE,
        },
        "ghslTiles": {"used": tiles[0], "missing": tiles[1]},
        "rules": {
            "cells": "res-5 cells whose centre lies inside the country's polygons (holes excluded; rings cut at ±180°)",
            "smallParts": "a polygon part holding no cell centre adds the cell containing its representative point",
            "population": (
                "each 30 arc-second pixel (a count) goes to the res-5 cell containing its centre, so a border cell "
                "includes the pixels of neighbouring land or sea inside it; rounded to whole people; tiles GHSL does "
                "not publish are open ocean and count as zero"
            ),
        },
        "centre": {"lat": round(centre[0], 4), "lon": round(centre[1], 4)},
        "bbox": [round(min(bbox_lats), 4), round(west, 4), round(max(bbox_lats), 4), round(east, 4)],
        "counts": {"cells": len(order), "population": sum(pop), "rescuedParts": rescued_parts},
        "cells": {"h3": order, "lat": lat, "lon": lon, "population": pop},
    }


# ---- surround ------------------------------------------------------------------------------------------------------


def ring_spacing_km(res: int = RESOLUTION) -> float:
    """Centre-to-centre distance between neighbouring cells: √3 × the mean edge length."""
    return math.sqrt(3.0) * h3.average_hexagon_edge_length(res, unit="km")


def cells_within(cells: set[str], radius_km: float) -> set[str]:
    """Cells outside `cells` within radius_km of them, by breadth-first grid rings from the edge cells."""
    rings = math.ceil(radius_km / ring_spacing_km(h3.get_resolution(next(iter(cells)))))
    frontier = {c for c in cells if any(n not in cells for n in h3.grid_ring(c, 1))}
    seen = set(cells)
    out: set[str] = set()
    for _ in range(rings):
        nxt = {n for c in frontier for n in h3.grid_ring(c, 1) if n not in seen}
        seen |= nxt
        out |= nxt
        frontier = nxt
    return out


def _feature_lon_box(f: dict) -> tuple[float, float, float, float]:
    """(lat_min, lat_max, west, east) of a feature's vertices; west > east when it crosses ±180°."""
    pts = [pt for outer, holes in geometry_polygons(f["geometry"]) for pt in outer]
    west, east = lon_extent(x for x, _ in pts)
    ys = [y for _, y in pts]
    return min(ys), max(ys), west, east


def _in_box(lat: float, lon: float, box: tuple[float, float, float, float]) -> bool:
    la0, la1, w, e = box
    return la0 <= lat <= la1 and (w <= lon <= e if w <= e else (lon >= w or lon <= e))


def surround_cells(features: list[dict], iso3: str, cells: set[str], radius_km: float = SURROUND_KM) -> dict[str, str]:
    """{cell: the ISO_A3 (else ADM0_A3) of the feature holding its centre} for the other countries' land within
    radius_km of `cells`. Only features whose box holds one of the ring cells are filled."""
    iso3 = iso3.upper()
    ring = cells_within(cells, radius_km)
    centres = {c: h3.cell_to_latlng(c) for c in ring}
    out: dict[str, str] = {}
    for f in features:
        code = f.get("ISO_A3") if f.get("ISO_A3") not in (None, "", "-99") else f.get("ADM0_A3")
        if code == iso3 or f.get("ADM0_A3") == iso3:
            continue
        box = _feature_lon_box(f)
        if not any(_in_box(la, lo, box) for la, lo in centres.values()):
            continue
        land, _ = country_cells(geometry_polygons(f["geometry"]))
        for c in land & ring:
            out.setdefault(c, str(code))
    return out


def build_surround(iso3: str, owner: dict[str, str], population: dict[str, float], radius_km: float) -> dict:
    """The surround document: provenance, then the cell columns (sorted by H3 index) with each cell's country."""
    order = sorted(owner)
    codes = sorted(set(owner.values()))
    lat, lon, pop, country = [], [], [], []
    for c in order:
        la, lo = h3.cell_to_latlng(c)
        lat.append(round(la, 4))
        lon.append(round(lo, 4))
        pop.append(round(population.get(c, 0.0)))
        country.append(codes.index(owner[c]))
    return {
        "version": VERSION,
        "iso3": iso3,
        "radiusKm": radius_km,
        "builtAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "rule": (
            "res-5 cells within the radius of the country (grid rings from its edge cells) whose centre lies inside "
            "another Natural Earth feature; population as for the country"
        ),
        "countries": codes,
        "counts": {"cells": len(order), "population": sum(pop)},
        "cells": {"h3": order, "lat": lat, "lon": lon, "population": pop, "country": country},
    }


def write_index(out_dir: Path) -> list[dict]:
    """`index.json`: one entry per country file in out_dir, sorted by name."""
    index = []
    for f in sorted(out_dir.glob("*.json")):
        if f.name == "index.json" or f.name.endswith(".surround.json"):
            continue
        doc = json.loads(f.read_text())
        index.append(
            {
                "iso3": doc["iso3"],
                "name": doc["name"],
                "cells": doc["counts"]["cells"],
                "population": doc["counts"]["population"],
                "lat": doc["centre"]["lat"],
                "lon": doc["centre"]["lon"],
                "bbox": doc["bbox"],
            }
        )
    index.sort(key=lambda e: e["name"])
    (out_dir / "index.json").write_text(json.dumps(index, indent=1, ensure_ascii=False) + "\n")
    return index


def build_country_surround(iso3: str, cells: set[str], features: list[dict], read: TileReader) -> dict:
    t0 = time.time()
    owner = surround_cells(features, iso3, cells)
    print(f"{iso3} surround: {len(owner)} cells in {len(set(owner.values()))} countries", file=sys.stderr)
    population, _, _ = country_population(set(owner), read, progress=True)
    doc = build_surround(iso3.upper(), owner, population, SURROUND_KM)
    doc["counts"]["seconds"] = round(time.time() - t0, 1)
    return doc


def build_country(iso3: str, features: list[dict], borders_version: str | None, read: TileReader) -> dict:
    t0 = time.time()
    name, polygons = select_country(features, iso3)
    cells, rescued = country_cells(polygons)
    largest = max(polygons, key=polygon_area_km2)
    print(f"{iso3}: {len(polygons)} polygon parts, {len(cells)} cells ({rescued} rescued parts)", file=sys.stderr)
    population, used, missing = country_population(cells, read, progress=True)
    doc = build(
        iso3.upper(),
        name,
        cells,
        population,
        centre=representative_point(largest),
        borders_version=borders_version,
        rescued_parts=rescued,
        tiles=(used, missing),
    )
    doc["counts"]["seconds"] = round(time.time() - t0, 1)
    return doc


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="H3 res-5 cells with population for whole countries")
    p.add_argument("iso3", nargs="*", help="ISO 3166-1 alpha-3 codes (Natural Earth ISO_A3, else ADM0_A3)")
    p.add_argument("--out-dir", default=str(ROOT / "public" / "data" / "countries"))
    p.add_argument("--borders-dir", default=str(ROOT / "raw" / "naturalearth"))
    p.add_argument("--cache-dir", default=str(ROOT / "raw" / "demand"))
    p.add_argument("--surround-only", action="store_true", help="rebuild only the surround of existing country files")
    a = p.parse_args(argv)
    out_dir = Path(a.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    if a.iso3:
        version, features = read_borders(fetch_borders(Path(a.borders_dir)))
        read = ghsl_reader(Path(a.cache_dir))
        for code in a.iso3:
            out = out_dir / f"{code.upper()}.json"
            if a.surround_only:
                doc = json.loads(out.read_text())
            else:
                doc = build_country(code, features, version, read)
                seconds = doc["counts"].pop("seconds")
                out.write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False))
                print(json.dumps({**doc["counts"], "bytes": out.stat().st_size, "seconds": seconds, "out": str(out)}))
            sur = build_country_surround(doc["iso3"], set(doc["cells"]["h3"]), features, read)
            seconds = sur["counts"].pop("seconds")
            out = out_dir / f"{doc['iso3']}.surround.json"
            out.write_text(json.dumps(sur, separators=(",", ":"), ensure_ascii=False))
            print(json.dumps({**sur["counts"], "bytes": out.stat().st_size, "seconds": seconds, "out": str(out)}))
    write_index(out_dir)
    return 0


if __name__ == "__main__":
    sys.exit(main())
