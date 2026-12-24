"""Build a global proxy, never a substitute for a measured population raster.

Allocate each Natural Earth population estimate over its land cells with a
uniform area floor plus a light intensity weight. Retain border fragments.
"""

import json
import math
from collections import defaultdict
from pathlib import Path

import h3
import numpy as np
from PIL import Image

from .countries import country_cells, geometry_polygons, read_borders

ROOT = Path(__file__).resolve().parents[2]


def distribute(cells, total, lights):
    """Largest remainder rounding preserves each country's rounded total."""
    rows = []
    height, width = lights.shape
    for cell in sorted(cells):
        lat, lon = h3.cell_to_latlng(cell)
        y = min(height - 1, int((90 - lat) * height / 180))
        x = int((180 + lon) * width / 360) % width
        intensity = max(0, int(lights[y, x]) - 10)
        rows.append((cell, h3.cell_area(cell) * (1 + intensity**2 / 16)))
    if not rows:
        raise ValueError("No land cells")
    scale = total / math.fsum(w for _, w in rows)
    expected = [w * scale for _, w in rows]
    counts = [math.floor(v) for v in expected]
    order = sorted(range(len(rows)), key=lambda i: expected[i] - counts[i], reverse=True)
    for i in order[: total - sum(counts)]:
        counts[i] += 1
    if sum(counts) != total:
        raise ValueError("Population changed during rounding")
    return {row[0]: n for row, n in zip(rows, counts, strict=True)}


def build(out: Path):
    version, features = read_borders(ROOT / "raw/naturalearth/ne_10m_admin_0_countries.zip")
    with Image.open(ROOT / "raw/nasa/BlackMarble_2016_3km.jpg") as source:
        lights = np.asarray(source.convert("L").resize((2700, 1350), Image.Resampling.BOX))
    shards = defaultdict(list)
    world = defaultdict(int)
    countries = {}
    for feature in features:
        code = feature["ADM0_A3"]
        if code == "ATA":  # polar polygon and seasonal station population are outside this proxy
            continue
        total = round(feature["POP_EST"])
        countries[code] = [feature["ADMIN"], feature["POP_YEAR"], total]
        cells, _ = country_cells(geometry_polygons(feature["geometry"]), 5)
        for cell, count in distribute(cells, total, lights).items():
            shards[h3.cell_to_parent(cell, 0)].append([cell, code, count])
            world[h3.cell_to_parent(cell, 3), code] += count
    out.mkdir(parents=True, exist_ok=True)
    for key, rows in shards.items():
        (out / f"{key}.json").write_text(json.dumps(rows, separators=(",", ":")))
    meta = {
        "naturalEarth": version,
        "lights": "NASA Black Marble 2016",
        "countries": countries,
        "shards": sorted(shards),
        "proxy": True,
    }
    (out / "index.json").write_text(json.dumps(meta, indent=1))
    (out / "r3.json").write_text(
        json.dumps([[cell, code, n] for (cell, code), n in sorted(world.items())], separators=(",", ":"))
    )


if __name__ == "__main__":
    build(ROOT / "public/data/world")
