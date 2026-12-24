"""ADR-016 in Python: per-link beam sharing and the cap on beams per cell, on the same hand-solved cases as
tests/link-model.test.ts, and a schema-3 file written by the browser code read, checked and re-solved here."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

from starthread_pipeline.alloc.greedy import solve_greedy
from starthread_pipeline.alloc.model import Allocation, Problem, check_conservation
from starthread_pipeline.alloc.reference import solve_reference
from starthread_pipeline.alloc.scenario import allocation_from_json, problem_from_json, verify_file

FIXTURE = Path(__file__).parent / "fixtures" / "scenarios" / "links-schema3.json"


def problem(demand, elig, share, beams=1, beam_cap=12.0, cap=float("inf")) -> Problem:
    elig = np.array(elig, dtype=bool)
    C, S = elig.shape
    return Problem(
        np.array(demand, float),
        np.ones(C),
        np.full(S, beams),
        np.full(S, beam_cap),
        np.zeros(S),
        np.array([1e6]),
        elig,
        np.ones((S, 1), dtype=bool),
        [],
        tdm=1,
        max_hops=2,
        share=np.array(share, float),
        max_beams_per_cell=cap,
    )


def test_a_link_shared_three_ways_carries_a_third_and_one_beam_serves_three_cells():
    p = problem([12, 12, 12], [[1], [1], [1]], [[3], [3], [3]])
    g = solve_greedy(p)
    assert g.objective(p) == pytest.approx(12)
    assert g.a[:, 0].tolist() == pytest.approx([4, 4, 4])
    assert check_conservation(p, g) == []


def test_whole_and_half_beam_links_compete_for_one_beam():
    p = problem([12, 6], [[1], [1]], [[1], [2]])
    assert solve_greedy(p, [0, 1]).objective(p) == pytest.approx(12)
    assert solve_greedy(p, [1, 0]).objective(p) == pytest.approx(6)
    # the reference sees both orders and keeps the better one
    assert solve_reference(p)[0].objective(p) == pytest.approx(12)


def test_beams_per_cell_cap():
    free = problem([10], [[1, 1, 1]], [[1, 1, 1]], beam_cap=3.0)
    capped = problem([10], [[1, 1, 1]], [[1, 1, 1]], beam_cap=3.0, cap=2)
    assert solve_greedy(free).objective(free) == pytest.approx(9)
    g = solve_greedy(capped)
    assert g.objective(capped) == pytest.approx(6)
    assert check_conservation(capped, g) == []
    ref, status = solve_reference(capped)
    assert status == "optimal" and ref.objective(capped) == pytest.approx(6) and check_conservation(capped, ref) == []


def test_the_checker_catches_each_new_violation():
    p = problem([12, 12], [[1], [1]], [[2], [2]], cap=1)
    ok = Allocation(np.array([[6.0], [6.0]]), np.ones((2, 1)), np.array([[12.0]]), {})
    assert check_conservation(p, ok) == []
    assert "traffic without assigned beam or above per-beam share" in check_conservation(
        p, Allocation(np.array([[7.0], [5.0]]), np.ones((2, 1)), np.array([[12.0]]), {})
    )
    q = problem([12, 12], [[1], [1]], [[1], [2]])
    assert "beam occupancy exceeded" in check_conservation(q, ok)
    r = problem([12], [[1, 1]], [[1, 1]], cap=1)
    two = Allocation(np.array([[6.0, 6.0]]), np.ones((1, 2)), np.array([[6.0], [6.0]]), {})
    assert "beams per cell exceeded" in check_conservation(r, two)


def test_schema_3_from_the_browser_is_read_checked_and_re_solved_to_the_same_numbers():
    doc = json.loads(FIXTURE.read_text())
    p = problem_from_json(doc["problem"])
    assert p.max_beams_per_cell == 2 and p.share is not None
    assert p.link_share[0].tolist() == [1, 2, 3]
    for name, al in doc["allocations"].items():
        a = allocation_from_json(al, p)
        assert check_conservation(p, a) == [], name
        assert a.objective(p) == pytest.approx(doc["browserResults"][name]["objective"]), name
    # an independent implementation of the greedy gives the browser's number
    assert solve_greedy(p).objective(p) == pytest.approx(doc["browserResults"]["greedy"]["objective"])
    ref, status = solve_reference(p)
    assert status == "optimal" and check_conservation(p, ref) == []
    assert ref.objective(p) >= max(r["objective"] for r in doc["browserResults"].values()) - 1e-6
    assert all(v["violations"] == [] for k, v in verify_file(str(FIXTURE)).items() if k != "fingerprintMatches")


def test_a_wrong_share_in_the_file_is_caught():
    doc = json.loads(FIXTURE.read_text())
    doc["problem"]["shareRows"][0] = [3, 3, 3]  # tighter shares than the browser solved under
    p = problem_from_json(doc["problem"])
    bad = [check_conservation(p, allocation_from_json(al, p)) for al in doc["allocations"].values()]
    assert any(bad)


def test_a_satellites_own_feeder_cap_holds_in_greedy_reference_and_checker():
    """Three cells of 10 on one satellite with 4 beams of 10 and two roomy gateways: 30 uncapped, 25 with a 25 cap."""
    elig = np.ones((3, 1), dtype=bool)
    p = Problem(
        np.full(3, 10.0),
        np.ones(3),
        np.array([4]),
        np.array([10.0]),
        np.zeros(1),
        np.array([100.0, 100.0]),
        elig,
        np.ones((1, 2), dtype=bool),
        [],
        tdm=1,
        max_hops=2,
        feeder_cap=np.array([25.0]),
    )
    g = solve_greedy(p)
    assert g.objective(p) == pytest.approx(25) and check_conservation(p, g) == []
    ref, status = solve_reference(p)
    assert status == "optimal" and ref.objective(p) == pytest.approx(25) and check_conservation(p, ref) == []
    over = Allocation(np.full((3, 1), 10.0), np.ones((3, 1)), np.array([[15.0, 15.0]]), {})
    assert "satellite feeder capacity exceeded" in check_conservation(p, over)


def test_relayed_traffic_counts_against_the_relaying_satellites_feeder():
    elig = np.array([[0, 1]] * 3, dtype=bool)
    p = Problem(
        np.full(3, 10.0),
        np.ones(3),
        np.array([4, 4]),
        np.array([10.0, 10.0]),
        np.zeros(2),
        np.array([100.0]),
        elig,
        np.array([[1], [0]], dtype=bool),
        [(1, 0, 1000.0)],
        tdm=1,
        max_hops=2,
        feeder_cap=np.array([25.0, 25.0]),
    )
    assert solve_greedy(p).objective(p) == pytest.approx(25)
    ref, _ = solve_reference(p)
    assert ref.objective(p) == pytest.approx(25) and check_conservation(p, ref) == []
