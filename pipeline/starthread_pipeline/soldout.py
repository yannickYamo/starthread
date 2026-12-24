"""Validation against Starlink's own sold-out areas (EVIDENCE 2026-10-27).

Starlink's availability map draws H3 resolution-5 areas, the model's grid, and between January and April 2025 it
listed US areas as "Sold Out". This module scores a country run (the CSV that Coverage exports) against one snapshot:

- the model's score per area: the share of demand left unserved (population model) or the capacity per person, lower
  meaning shorter (capacity model);
- the area under the ROC curve for telling sold-out areas from the others, ties averaged, and the precision of the N
  most-stressed areas, N being the number of sold-out areas among the candidates, exact and within one ring;
- the same for the naive baseline, "the most populated areas", which the model has to beat to be worth anything.

    python -m starthread_pipeline.soldout score RUN.csv [SNAPSHOT]
    python -m starthread_pipeline.soldout fetch OUT_DIR      # re-derive the list (needs geobuf)
"""

from __future__ import annotations

import csv
import gzip
import json
import sys
import time
from pathlib import Path

import h3
import numpy as np

HERE = Path(__file__).resolve().parents[1] / "validation"
SOLD = HERE / "starlink-soldout-us-2025.csv"
DEFAULT_SNAPSHOT = "20250329090912"  # the US peak, 922 areas
CDX = "https://web.archive.org/cdx/search/cdx?url=starlink.com/public-files/availability-cells.pb&collapse=digest&output=json"


def sold_out(snapshot: str = DEFAULT_SNAPSHOT, path: Path | None = None) -> set[str]:
    with (path or SOLD).open() as f:
        return {r["h3_res5"] for r in csv.DictReader(f) if r["snapshot"] == snapshot}


def ranks(x: np.ndarray) -> np.ndarray:
    """1-based ranks with ties averaged."""
    order = np.argsort(x, kind="mergesort")
    r = np.empty(len(x))
    xs = x[order]
    i = 0
    while i < len(x):
        j = i
        while j + 1 < len(x) and xs[j + 1] == xs[i]:
            j += 1
        r[order[i : j + 1]] = (i + j) / 2 + 1
        i = j + 1
    return r


def auc(score: np.ndarray, y: np.ndarray) -> float:
    """Probability that a sold-out area scores higher than another (Mann-Whitney), ties counting half."""
    pos, neg = int(y.sum()), int((~y).sum())
    return float((ranks(score)[y].sum() - pos * (pos + 1) / 2) / (pos * neg))


def precision_at_n(score: np.ndarray, y: np.ndarray, ids: list[str], sold: set[str]) -> tuple[float, float]:
    """Of the N highest-scoring areas (N = sold-out areas among the candidates): the share sold out, and the share
    within one ring of a sold-out area."""
    n = int(y.sum())
    # Average over all possible orderings of a tie at the cutoff.
    cutoff = np.partition(score, -n)[-n]
    above, tied = score > cutoff, score == cutoff
    weights = above.astype(float) + tied * ((n - above.sum()) / tied.sum())
    near = set().union(*(h3.grid_disk(c, 1) for c in sold))
    return float(weights @ y / n), float(weights @ np.array([i in near for i in ids]) / n)


def score_run(run_csv: Path, snapshot: str = DEFAULT_SNAPSHOT) -> dict:
    with run_csv.open() as f:
        rows = list(csv.DictReader(f))
    sold = sold_out(snapshot)
    ids = [r["h3"] for r in rows]
    if not sold:
        raise ValueError("Unknown or empty sold-out snapshot")
    if not ids or len(set(ids)) != len(ids) or any(not h3.is_valid_cell(i) or h3.get_resolution(i) != 5 for i in ids):
        raise ValueError("Expected unique resolution-5 areas")
    y = np.array([i in sold for i in ids])
    if not y.any() or y.all():
        raise ValueError("Scoring requires both sold-out and other areas")
    pop = np.array([float(r["population"]) for r in rows])
    demand = np.array([float(r["demand_mbps"]) for r in rows])
    served = np.array([float(r["served_mbps"]) for r in rows])
    # the population model asks people × take rate × rate; the capacity model asks a fixed amount everywhere
    if not np.isfinite([pop, demand, served]).all() or (pop <= 0).any() or (demand <= 0).any() or (served < 0).any():
        raise ValueError("Invalid population, demand or service")
    models = {r.get("demand_model") for r in rows}
    if models == {None}:
        # Old exports rounded each demand to 0.001. Intersect possible per-person rates.
        proportional = ((demand - 0.0005) / pop).max() <= ((demand + 0.0005) / pop).min()
        constant = np.ptp(demand) == 0
        if proportional == constant:
            raise ValueError("Ambiguous legacy export. Specify demand_model")
        population_model = proportional
    elif models in ({"population"}, {"capacity"}):
        population_model = models == {"population"}
    else:
        raise ValueError("Expected one demand_model")
    model = 1 - np.minimum(1, served / np.maximum(demand, 1e-9)) if population_model else -served / np.maximum(pop, 1)
    out = {"snapshot": snapshot, "areas": len(ids), "soldOutAmongThem": int(y.sum()), "baseRate": float(y.mean())}
    out["demandModel"] = "population" if population_model else "capacity"
    for name, s in (("model", model), ("mostPopulated", pop)):
        p, ring = precision_at_n(s, y, ids, sold)
        out[name] = {"auc": round(auc(s, y), 3), "precisionAtN": round(p, 3), "withinOneRing": round(ring, 3)}
    return out


def fetch(out_dir: Path) -> None:
    """Re-derive the list from the Internet Archive's copies (gzip-wrapped geobuf), 10 s between requests."""
    import geobuf  # optional, only to re-derive the list
    import httpx

    rows = httpx.get(CDX, timeout=60).json()[1:]
    out = []
    for r in rows:
        ts = r[1]
        if not ts.startswith("2025"):
            continue
        raw = httpx.get(
            f"https://web.archive.org/web/{ts}id_/https://starlink.com/public-files/availability-cells.pb", timeout=120
        ).content
        g = geobuf.decode(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)
        for feat in g["features"]:
            if feat["properties"].get("expected") != "Sold Out":
                continue
            for poly in feat["geometry"]["coordinates"]:
                ring = [(p[1] / 1e6, p[0] / 1e6) for p in poly[0][:-1]]
                lat, lon = sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
                if 18 < lat < 72 and -170 < lon < -60:
                    out.append((ts, h3.latlng_to_cell(lat, lon, 5)))
        time.sleep(10)
    out_dir.mkdir(parents=True, exist_ok=True)
    with (out_dir / SOLD.name).open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["snapshot", "h3_res5"])
        w.writerows(sorted(set(out)))


if __name__ == "__main__":
    if sys.argv[1] == "fetch":
        fetch(Path(sys.argv[2]))
    else:
        print(json.dumps(score_run(Path(sys.argv[2]), *sys.argv[3:4]), indent=1))
