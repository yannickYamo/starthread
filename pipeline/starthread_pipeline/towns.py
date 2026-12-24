"""Town-level population for the coverage map: each populated H3 resolution-5 area of a country split
into its resolution-7 children (about 5 km² each, 49 to an area), from the same GHSL 1 km grid, so a zoomed-in map
shows where in an area people live. Display only: the model still allocates per resolution-5 area.

Output `public/data/countries/<ISO3>.towns.bin`, in the order of the country file's areas:
    per area: uint8 n, then n × (uint8 child position, uint8 people), people = round(32 · log10(1 + p)), at most 255
A pixel goes to the resolution-7 cell holding its centre, and that cell to its resolution-5 parent; H3 does not nest
exactly, so a few edge pixels change area (the area totals stay those of the country file).

    python -m starthread_pipeline.towns USA GBR ...
"""

from __future__ import annotations

import json
import math
import sys
from collections import defaultdict
from pathlib import Path

import h3
import numpy as np

from . import countries

AREA_RES, TOWN_RES = 5, 7
ROOT = Path(__file__).resolve().parents[2]


def quantize(p: float) -> int:
    return min(255, round(32 * math.log10(1 + p)))


def town_population(area_cells: set[str], read: countries.TileReader) -> dict[str, dict[int, float]]:
    """Per area, people per child position, from the tiles under the areas."""
    out: dict[str, dict[int, float]] = defaultdict(lambda: defaultdict(float))
    for (row, col), box in countries.tile_boxes(area_cells).items():
        got = read(row, col, box)
        if got is None:
            continue
        window, (lon0, lat0, dx, dy) = got
        rows, cols = np.nonzero(window > 0)
        for r, c, v in zip(rows.tolist(), cols.tolist(), window[rows, cols].tolist(), strict=True):
            town = h3.latlng_to_cell(lat0 - (r + 0.5) * dy, lon0 + (c + 0.5) * dx, TOWN_RES)
            area = h3.cell_to_parent(town, AREA_RES)
            if area in area_cells:
                out[area][h3.cell_to_child_pos(town, AREA_RES)] += v
    return out


def encode(order: list[str], towns: dict[str, dict[int, float]]) -> bytes:
    buf = bytearray()
    for area in order:
        kids = sorted((pos, quantize(p)) for pos, p in towns.get(area, {}).items() if quantize(p) > 0)
        buf.append(len(kids))
        for pos, q in kids:
            buf += bytes((pos, q))
    return bytes(buf)


def build(iso3: str, out_dir: Path, cache_dir: Path) -> dict:
    doc = json.loads((out_dir / f"{iso3}.json").read_text())
    order = doc["cells"]["h3"]
    towns = town_population(set(order), countries.ghsl_reader(cache_dir))
    data = encode(order, towns)
    (out_dir / f"{iso3}.towns.bin").write_bytes(data)
    return {"iso3": iso3, "areas": len(order), "towns": (len(data) - len(order)) // 2, "bytes": len(data)}


if __name__ == "__main__":
    for code in sys.argv[1:]:
        print(build(code.upper(), ROOT / "public" / "data" / "countries", ROOT / "raw" / "demand"))
