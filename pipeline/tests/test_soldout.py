import csv

import h3
import numpy as np
import pytest

from starthread_pipeline import soldout


def test_auc_counts_ties_as_half_and_matches_hand_cases():
    y = np.array([True, False, False, True])
    assert soldout.auc(np.array([4.0, 1, 2, 3]), y) == 1.0
    assert soldout.auc(np.array([1.0, 4, 3, 2]), y) == 0.0
    assert soldout.auc(np.ones(4), y) == 0.5


def test_score_run_beats_the_baseline_when_the_model_finds_the_sold_out_areas(tmp_path, monkeypatch):
    cells = [h3.latlng_to_cell(40 + i * 0.5, -100, 5) for i in range(20)]
    sold = set(cells[:4])
    path = tmp_path / "sold.csv"
    with path.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["snapshot", "h3_res5"])
        w.writerows([["s", c] for c in sold])
    monkeypatch.setattr(soldout, "SOLD", path)
    run = tmp_path / "run.csv"
    with run.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["h3", "lat", "lon", "population", "demand_mbps", "served_mbps", "beams"])
        for i, c in enumerate(cells):
            pop = 1000 + 10 * i  # the most populated are not the sold-out ones
            served = 0 if c in sold else pop * 0.05
            w.writerow([c, 0, 0, pop, pop * 0.05, served, 1])
    r = soldout.score_run(run, "s")
    assert r["soldOutAmongThem"] == 4
    assert r["model"]["auc"] == 1.0 and r["model"]["precisionAtN"] == 1.0
    assert r["mostPopulated"]["auc"] < 0.5
    assert r["demandModel"] == "population"
    with pytest.raises(ValueError, match="snapshot"):
        soldout.score_run(run, "unknown")
    original = run.read_text().splitlines()
    for lines, match in [([*original, original[1]], "unique"), (original[:3], "both")]:
        run.write_text("\n".join(lines))
        with pytest.raises(ValueError, match=match):
            soldout.score_run(run, "s")
    header = "h3,population,demand_mbps,served_mbps,demand_model"

    def score(value):
        run.write_text(
            "\n".join([header, *[f"{c},100,{value if i == 0 else 10 + i},5,population" for i, c in enumerate(cells)]])
        )
        return soldout.score_run(run, "s")

    assert score(10)["demandModel"] == "population"
    with pytest.raises(ValueError, match="Invalid"):
        score("nan")


def test_precision_splits_cutoff_ties_independent_of_order():
    ids = [h3.latlng_to_cell(40 + i, -100, 5) for i in range(4)]
    y = np.array([True, False, False, False])
    for order in [slice(None), slice(None, None, -1)]:
        assert soldout.precision_at_n(np.ones(4), y[order], ids[order], {ids[0]}) == (0.25, 0.25)
