"""Demand per H3 cell for a mission region: public/data/regions/<name>.json holds the resolution-5
cells that cover a disc (or a given cell set), one ring of background cells around it, and an estimated population
and demand per cell, so the browser's allocation engine loads a region without a backend.

Population source: GHSL GHS-POP R2023A, epoch 2025, WGS84 30 arc-second tiles (CC BY 4.0; see ghsl.py). Chosen over
Kontur Population (one 1+ GB global file for any region) and WorldPop (per country, so a region on a border needs
several national rasters and their totals are not harmonised) because one 10°×10° tile is a 2-8 MB download, the
tiles cover the planet with one licence and one epoch, and the 1 km pixel is fine against a 253 km² cell.

Aggregation: every 30" pixel is a population count (not a density), so no area weighting is needed; each pixel is
assigned to the res-5 cell containing the pixel's centre and a cell's population is the sum of its pixels (about 300
pixels per cell at the equator). Every pixel lands in exactly one cell, so population is conserved over the window;
the only edge effect is pixels straddling a cell edge, below 2 % of a cell at this ratio. Pixels that are NoData or
negative are skipped; unpublished tiles are open ocean and count as zero. Cell values are rounded to whole people.

Demand: demandMbps = population × takeRate × mbpsPerTerminal with takeRate 0.01 and 5 Mbps committed per terminal.
Both factors are in the header so the browser can rescale without a rebuild.

Run:  uv run python -m starthread_pipeline.demand --name nairobi --lat -1.2921 --lon 36.8219 --radius-km 150
      uv run python -m starthread_pipeline.demand --name custom --cells 857a6e43fffffff,857a6e47fffffff
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import time
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path

import h3
import numpy as np

from starthread_pipeline import ghsl

VERSION = 1
RESOLUTION = 5
TAKE_RATE = 0.01
MBPS_PER_TERMINAL = 5.0
BACKGROUND_RINGS = 1
ROOT = Path(__file__).resolve().parents[2]


def disc_cells(lat: float, lon: float, radius_km: float, res: int = RESOLUTION) -> set[str]:
    """Cells whose centre lies within radius_km of the point; the point's own cell is always included."""
    centre = h3.latlng_to_cell(lat, lon, res)
    spacing = h3.average_hexagon_edge_length(res, unit="km") * math.sqrt(3)
    k = math.ceil(radius_km / (0.7 * spacing)) + 1  # cells can be 30 % smaller than average; overshoot and filter
    out = {centre}
    for c in h3.grid_disk(centre, k):
        if h3.great_circle_distance(h3.cell_to_latlng(c), (lat, lon), unit="km") <= radius_km:
            out.add(c)
    return out


def background_cells(region: set[str], rings: int = BACKGROUND_RINGS) -> set[str]:
    """The cells within `rings` steps of the region that are not in it."""
    out: set[str] = set()
    for c in region:
        out.update(h3.grid_disk(c, rings))
    return out - region


def cells_bbox(cells: Iterable[str]) -> tuple[float, float, float, float]:
    """(lat_min, lat_max, lon_min, lon_max) over the cells' boundary vertices."""
    lats, lons = [], []
    for c in cells:
        for lat, lon in h3.cell_to_boundary(c):
            lats.append(lat)
            lons.append(lon)
    if max(lons) - min(lons) > 180:
        raise ValueError("region crosses the antimeridian; not supported")
    return min(lats), max(lats), min(lons), max(lons)


def aggregate_pixels(
    values: np.ndarray, transform: ghsl.Transform, wanted: set[str], res: int = RESOLUTION
) -> dict[str, float]:
    """Sum pixel counts into the wanted cells: a pixel belongs to the cell containing its centre."""
    lon0, lat0, dx, dy = transform
    acc: dict[str, float] = dict.fromkeys(wanted, 0.0)
    rows, cols = np.nonzero(values > 0)  # NoData (-200) and empty pixels carry no people
    vals = values[rows, cols]
    for r, c, v in zip(rows.tolist(), cols.tolist(), vals.tolist(), strict=True):
        cell = h3.latlng_to_cell(lat0 - (r + 0.5) * dy, lon0 + (c + 0.5) * dx, res)
        if cell in acc:
            acc[cell] += v
    return acc


def _tile_window(doc: dict, bbox: tuple[float, float, float, float]) -> tuple[np.ndarray, ghsl.Transform]:
    """The part of a tile that covers the bbox, with the window's own transform."""
    lat_min, lat_max, lon_min, lon_max = bbox
    lon0, lat0, dx, dy = doc["transform"]
    c0, c1 = math.floor((lon_min - lon0) / dx), math.ceil((lon_max - lon0) / dx)
    r0, r1 = math.floor((lat0 - lat_max) / dy), math.ceil((lat0 - lat_min) / dy)
    c0, r0 = max(c0, 0), max(r0, 0)
    return ghsl.read_window(doc, r0, r1, c0, c1), (lon0 + c0 * dx, lat0 - r0 * dy, dx, dy)


def population_from_ghsl(cells: set[str], cache_dir: Path) -> tuple[dict[str, float], list[str], list[str]]:
    """Population per cell from the GHSL tiles that intersect the cells; also the tile names used and missing."""
    bbox = cells_bbox(cells)
    totals: dict[str, float] = dict.fromkeys(cells, 0.0)
    used, missing = [], []
    for row, col in ghsl.tiles_for_bbox(*bbox):
        doc = ghsl.fetch_tile(row, col, cache_dir)
        if doc is None:
            missing.append(ghsl.tile_name(row, col))
            continue
        used.append(ghsl.tile_name(row, col))
        window, transform = _tile_window(doc, bbox)
        for cell, pop in aggregate_pixels(window, transform, cells).items():
            totals[cell] += pop
    return totals, used, missing


def build(
    name: str,
    region: set[str],
    population: dict[str, float],
    *,
    where: dict,
    rings: int = BACKGROUND_RINGS,
    take_rate: float = TAKE_RATE,
    mbps_per_terminal: float = MBPS_PER_TERMINAL,
    source: dict | None = None,
) -> dict:
    """The region document: header with provenance and the formula, then one record per cell (region first)."""
    background = background_cells(region, rings)
    cells = []
    for c in sorted(region) + sorted(background):
        lat, lon = h3.cell_to_latlng(c)
        pop = round(population.get(c, 0.0))
        cells.append(
            {
                "h3": c,
                "lat": round(lat, 5),
                "lon": round(lon, 5),
                "areaKm2": round(h3.cell_area(c, unit="km^2"), 1),
                "population": pop,
                "demandMbps": round(pop * take_rate * mbps_per_terminal, 2),
                "background": c in background,
                # the hexagon's vertices, so the browser draws cells without shipping the h3 library
                "boundary": [[round(la, 4), round(lo, 4)] for la, lo in h3.cell_to_boundary(c)],
            }
        )
    region_pop = sum(x["population"] for x in cells if not x["background"])
    bg_pop = sum(x["population"] for x in cells if x["background"])
    return {
        "version": VERSION,
        "builtAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "name": name,
        "region": where,
        "h3Resolution": RESOLUTION,
        "backgroundRings": rings,
        "source": source or {},
        "aggregation": (
            "each 30 arc-second pixel (a population count) is assigned to the res-5 cell containing its centre; a "
            "cell's population is the sum of its pixels, rounded to whole people; NoData and empty pixels are skipped; "
            "no area weighting (counts, not densities); tiles GHSL does not publish are open ocean and count as zero"
        ),
        "demand": {
            "takeRate": take_rate,
            "mbpsPerTerminal": mbps_per_terminal,
            "formula": "demandMbps = population * takeRate * mbpsPerTerminal",
            "note": "assumptions: 1 % of people as terminals at 5 Mbps committed each; rescale in the browser",
        },
        "counts": {
            "cells": len(cells),
            "regionCells": len(region),
            "backgroundCells": len(background),
            "population": region_pop + bg_pop,
            "regionPopulation": region_pop,
            "backgroundPopulation": bg_pop,
            "demandMbps": round(sum(x["demandMbps"] for x in cells), 2),
            "regionDemandMbps": round(sum(x["demandMbps"] for x in cells if not x["background"]), 2),
        },
        "cells": cells,
    }


WIDER_SUFFIX = "-r2"


def write_index(out_dir: Path) -> list[dict]:
    """`index.json`: one entry per disc region, the browser's list for nearest-region matching. Wider-ring builds
    (`<name>-r2.json`, the convergence variants) are listed under the base name's `wider` field, never as regions,
    so a place never matches a variant instead of its study region."""
    entries: dict[str, dict] = {}
    for f in sorted(out_dir.glob("*.json")):
        if f.name == "index.json" or f.stem.endswith(WIDER_SUFFIX):
            continue
        doc = json.loads(f.read_text())
        where = doc.get("region", {})
        if where.get("kind") != "disc":
            continue
        entries[doc["name"]] = {
            "name": doc["name"],
            "lat": where["lat"],
            "lon": where["lon"],
            "radiusKm": where["radiusKm"],
            "cells": doc["counts"]["cells"],
            "wider": (out_dir / f"{doc['name']}{WIDER_SUFFIX}.json").exists(),
        }
    index = list(entries.values())
    (out_dir / "index.json").write_text(json.dumps(index, indent=1) + "\n")
    return index


def _parse(argv: list[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Population and demand per H3 res-5 cell for one region")
    p.add_argument("--name", required=True, help="output name: public/data/regions/<name>.json")
    p.add_argument("--lat", type=float)
    p.add_argument("--lon", type=float)
    p.add_argument("--radius-km", type=float)
    p.add_argument("--cells", help="comma-separated H3 res-5 indexes instead of a disc")
    p.add_argument("--rings", type=int, default=BACKGROUND_RINGS, help="background ring width in cells")
    p.add_argument("--take-rate", type=float, default=TAKE_RATE)
    p.add_argument("--mbps", type=float, default=MBPS_PER_TERMINAL, help="committed Mbps per terminal")
    p.add_argument("--out-dir", default=str(ROOT / "public" / "data" / "regions"))
    p.add_argument("--cache-dir", default=str(ROOT / "raw" / "demand"))
    a = p.parse_args(argv)
    if a.cells is None and None in (a.lat, a.lon, a.radius_km):
        p.error("give --lat --lon --radius-km, or --cells")
    return a


def main(argv: list[str] | None = None) -> int:
    a = _parse(argv)
    t0 = time.time()
    if a.cells:
        region = {c.strip() for c in a.cells.split(",") if c.strip()}
        bad = [c for c in region if not h3.is_valid_cell(c) or h3.get_resolution(c) != RESOLUTION]
        if bad:
            raise SystemExit(f"not res-{RESOLUTION} cells: {bad}")
        where = {"kind": "cells", "inputCells": len(region)}
    else:
        region = disc_cells(a.lat, a.lon, a.radius_km)
        where = {
            "kind": "disc",
            "lat": a.lat,
            "lon": a.lon,
            "radiusKm": a.radius_km,
            "rule": "cell centre within radius",
        }
    cells = region | background_cells(region, a.rings)
    population, used, missing = population_from_ghsl(cells, Path(a.cache_dir))
    source = {
        "name": "GHSL GHS-POP R2023A, epoch 2025, WGS84 30 arc-second (about 1 km) population count",
        "product": ghsl.PRODUCT,
        "url": ghsl.RELEASE_URL,
        "tileUrl": ghsl.TILE_URL,
        "tiles": used,
        "tilesMissing": missing,
        "licence": ghsl.LICENCE,
        "citation": ghsl.CITATION,
        "attribution": "© European Union, 1995-2026, GHSL GHS-POP R2023A (CC BY 4.0); summed into H3 res-5 cells by Starthread",
    }
    doc = build(
        a.name,
        region,
        population,
        where=where,
        rings=a.rings,
        take_rate=a.take_rate,
        mbps_per_terminal=a.mbps,
        source=source,
    )
    out_dir = Path(a.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"{a.name}.json"
    with open(out, "w") as f:
        json.dump(doc, f, indent=1)
    write_index(out_dir)
    print(
        json.dumps(
            {**doc["counts"], "bytes": out.stat().st_size, "seconds": round(time.time() - t0, 1), "out": str(out)}
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
