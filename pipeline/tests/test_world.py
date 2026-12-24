"""Check every shipped country fragment, including the shard/parent relationship."""

import json
from collections import Counter
from pathlib import Path

import h3
import numpy as np

from starthread_pipeline.world import distribute

WORLD = Path(__file__).resolve().parents[2] / "public/data/world"


def test_all_shards_conserve_country_and_parent_counts():
    index = json.loads((WORLD / "index.json").read_text())
    counts = Counter()
    parents = Counter()
    assert index["proxy"] and len(index["countries"]) >= 250
    for shard in index["shards"]:
        seen = set()
        for cell, code, n in json.loads((WORLD / f"{shard}.json").read_text()):
            assert h3.get_resolution(cell) == 5
            assert h3.cell_to_parent(cell, 0) == shard
            assert isinstance(n, int) and n >= 0
            assert (cell, code) not in seen
            seen.add((cell, code))
            parents[h3.cell_to_parent(cell, 3), code] += n
            counts[code] += n
    assert dict(counts) == {code: record[2] for code, record in index["countries"].items()}
    rows = json.loads((WORLD / "r3.json").read_text())
    assert len(rows) == len(parents)
    assert dict(parents) == {(cell, code): n for cell, code, n in rows}


def test_low_population_and_unlit_cells_do_not_lose_people():
    cells = h3.grid_disk(h3.latlng_to_cell(0, 0, 5), 1)
    result = distribute(cells, 3, np.zeros((8, 8)))
    assert len(result) == 7
    assert sum(result.values()) == 3
