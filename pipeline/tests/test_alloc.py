"""Phase 0 allocation spike: hand-checked cases + property tests + heuristic-vs-reference gap."""

import json

import numpy as np
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from starthread_pipeline.alloc import Problem, check_conservation, solve_greedy, solve_reference
from starthread_pipeline.alloc.greedy import solve_demand_aware


def toy(
    gw_cap=(10.0, 10.0),
    background=(0, 0, 0),
    laser=None,
    elig=None,
    demand=(4, 4, 4, 4),
    weight=(1, 1, 1, 1),
    beams=(2, 2, 2),
    beam_cap=3.0,
    tdm=1,
):
    C, S, G = len(demand), len(beams), len(gw_cap)
    e = np.ones((C, S), dtype=bool) if elig is None else np.array(elig, dtype=bool)
    feeder = np.array([[True, False], [False, True], [False, False]], dtype=bool)[:S, :G]  # sat2 has no direct gateway
    return Problem(
        np.array(demand, float),
        np.array(weight, float),
        np.array(beams),
        np.full(S, beam_cap),
        np.array(background, float),
        np.array(gw_cap, float),
        e,
        feeder,
        laser or [],
        tdm=tdm,
        max_hops=2,
    )


def test_case_binding_gateway():
    """Hand check: 2 sats with gateways (3 units each: 2 beams × 3 cap... capped by gw 2.0) -> served = 2+2 = 4, not 12."""
    p = toy(gw_cap=(2.0, 2.0))
    al = solve_greedy(p)
    assert not check_conservation(p, al)
    assert al.served.sum() == pytest.approx(4.0)  # gateways bind: 2 + 2
    ref, status = solve_reference(p)
    assert status == "optimal"
    assert ref.objective(p) == pytest.approx(4.0)
    # relax the gateways -> beams bind: sat0 6 + sat1 6 = 12, sat2 unreachable (no feeder, no laser)
    p2 = toy(gw_cap=(100.0, 100.0))
    ref2, _ = solve_reference(p2)
    assert ref2.objective(p2) == pytest.approx(12.0)


def test_case_redundant_gateway_no_change():
    """Hand check: with gateways at 100 the outage of gateway 1 changes nothing for cells sat0 can serve alone."""
    p = toy(gw_cap=(100.0, 100.0), demand=(3, 3), weight=(1, 1), beams=(2, 2, 2))
    base, _ = solve_reference(p)
    p_out = toy(gw_cap=(100.0, 0.0), demand=(3, 3), weight=(1, 1), beams=(2, 2, 2))
    out, _ = solve_reference(p_out)
    assert base.objective(p) == pytest.approx(6.0) and out.objective(p_out) == pytest.approx(
        6.0
    )  # sat0 serves both (2 beams × 3)


def test_case_laser_unlocks_satellite_without_gateway():
    """sat2 has no gateway; a laser to sat0 lets its beams count, bounded by laser capacity."""
    p = toy(gw_cap=(100.0, 100.0), demand=(6, 6, 6, 6), laser=[(2, 0, 2.5)])
    ref, _ = solve_reference(p)
    assert ref.objective(p) == pytest.approx(12.0 + 2.5)
    assert not check_conservation(p, ref)


def test_case_eligibility_change_without_allocation_change():
    """Lowering the mask makes sat2 eligible for more cells, but it still has no feeder path: allocation unchanged."""
    p_a = toy(gw_cap=(100.0, 100.0), elig=[[1, 1, 0], [1, 1, 0], [1, 1, 0], [1, 1, 0]])
    p_b = toy(gw_cap=(100.0, 100.0), elig=[[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]])
    a, _ = solve_reference(p_a)
    b, _ = solve_reference(p_b)
    assert a.objective(p_a) == pytest.approx(b.objective(p_b)) == pytest.approx(12.0)


def test_background_load_reduces_what_the_region_gets():
    p = toy(gw_cap=(100.0, 100.0), background=(4.0, 4.0, 0.0))
    ref, _ = solve_reference(p)
    assert ref.objective(p) == pytest.approx(4.0)  # (6-4)+(6-4)
    assert not check_conservation(p, ref)


@settings(max_examples=60, deadline=None)
@given(st.integers(1, 5), st.integers(1, 4), st.integers(1, 2), st.integers(0, 10**6))
def test_heuristics_are_feasible_and_within_reference(C, S, G, seed):
    rng = np.random.default_rng(seed)
    feeder = rng.uniform(size=(S, G)) < 0.6
    beams = rng.integers(1, 4, S)
    beam_cap = rng.uniform(1, 3, S)
    # background only where a direct feeder exists, within capacity; reserve gateway capacity for it so the instance is feasible
    background = np.where(feeder.any(axis=1), rng.uniform(0, 1, S) * beams * beam_cap * 0.5, 0.0)
    gw_cap = rng.uniform(1, 8, G)
    for s in range(S):
        if background[s] > 0:
            gw_cap[np.argmax(feeder[s])] += background[s]
    p = Problem(
        rng.uniform(0.5, 5, C),
        rng.uniform(0.5, 3, C),
        beams,
        beam_cap,
        background,
        gw_cap,
        rng.uniform(size=(C, S)) < 0.7,
        feeder,
        [(u, v, float(rng.uniform(0.5, 3))) for u in range(S) for v in range(S) if u != v and rng.uniform() < 0.3],
        tdm=int(rng.integers(1, 3)),
    )
    g = solve_greedy(p)
    d = solve_demand_aware(p, iters=20)
    r, status = solve_reference(p)
    assert not check_conservation(p, g), check_conservation(p, g)
    assert not check_conservation(p, d), check_conservation(p, d)
    assert status in ("optimal", "feasible")
    assert g.objective(p) <= r.objective(p) + 1e-6 and d.objective(p) <= r.objective(p) + 1e-6
    assert d.objective(p) >= g.objective(p) - 1e-9


def _feasible_toy():
    p = toy(gw_cap=(2.0, 2.0))
    al = solve_greedy(p)
    assert not check_conservation(p, al)
    return p, al


@pytest.mark.parametrize(
    "mutate, expected",
    [
        (lambda al: al.a.__setitem__((0, 0), np.nan), "invalid allocation value"),
        (lambda al: al.y.__setitem__((0, 0), -1.0), "invalid allocation value"),
        (lambda al: al.f.update({(99, 100): 1.0}), "unknown laser edge"),
        (lambda al: setattr(al, "b", al.b.astype(float) + 0.5), "nonbinary beam assignment"),
        (lambda al: setattr(al, "a", al.a[:-1]), "allocation dimensions"),
        (lambda al: al.y.__setitem__((0, 0), 50.0), "gateway capacity exceeded"),
        (lambda al: al.a.__setitem__((0, 0), al.a[0, 0] + 100.0), "served > demand"),
        (lambda al: al.a.__setitem__((0, 2), 1.0), "traffic without assigned beam or above per-beam share"),
    ],
)
def test_conservation_checker_detects_each_violation(mutate, expected):
    """The checker is itself under test: a hand-broken allocation must be reported (survived mutation 2026-10-14)."""
    p, al = _feasible_toy()
    mutate(al)
    found = check_conservation(p, al)
    assert found, "checker reported a broken allocation as feasible"
    if expected:
        assert expected in found


def test_reference_respects_the_laser_hop_limit():
    """A gateway reachable only through three laser edges: with max_hops 2 the reference cannot use it, with 3 it can
    (and then one beam share, 3 units, is the cap for a single cell-satellite pair)."""
    p = Problem(
        np.array([6.0]),
        np.array([1.0]),
        np.array([2, 2, 2, 2]),
        np.full(4, 3.0),
        np.zeros(4),
        np.array([100.0]),
        np.array([[False, False, False, True]]),
        np.array([[True], [False], [False], [False]]),
        [(3, 2, 10.0), (2, 1, 10.0), (1, 0, 10.0)],
        tdm=1,
        max_hops=2,
    )
    from starthread_pipeline.alloc.reference import reachable_cells

    assert reachable_cells(p) == []
    p.laser.reverse()
    assert reachable_cells(p) == []
    ref2, status2 = solve_reference(p)
    assert status2 == "optimal"
    assert ref2.objective(p) == pytest.approx(0.0)
    assert not check_conservation(p, ref2)
    p.max_hops = 3
    assert reachable_cells(p) == [0]
    ref3, _ = solve_reference(p)
    assert ref3.objective(p) == pytest.approx(3.0)  # one beam share (beam_cap / tdm) per cell-satellite pair
    assert not check_conservation(p, ref3)


def test_maxmin_objective_is_fairer_and_never_mixed_with_throughput():
    p = toy(gw_cap=(3.0, 3.0), demand=(4, 4, 4, 4), weight=(1, 1, 1, 1))
    thr, _ = solve_reference(p, objective="throughput")
    fair, _ = solve_reference(p, objective="maxmin")
    assert not check_conservation(p, fair)
    assert fair.jain(p) >= thr.jain(p) - 1e-6
    # a max-min solution never beats the throughput optimum on the throughput objective
    assert fair.objective(p) <= thr.objective(p) + 1e-6


def test_scenario_file_round_trips_and_verifies(tmp_path):
    from starthread_pipeline.alloc.scenario import (
        allocation_to_json,
        problem_from_json,
        problem_to_json,
        solve_file,
        verify_file,
    )

    p = toy(gw_cap=(2.0, 2.0))
    doc = {"schema": 1, "meta": {"assumptionSet": "test"}, "problem": problem_to_json(p), "allocations": {}}
    q = problem_from_json(doc["problem"])
    assert q.C == p.C and q.S == p.S and q.G == p.G and q.max_hops == p.max_hops
    doc["allocations"]["greedy"] = allocation_to_json(solve_greedy(p))
    path = tmp_path / "s.json"
    path.write_text(json.dumps(doc))
    res = solve_file(str(path))
    assert res["greedy"]["objective"] == pytest.approx(4.0)
    assert res["reference"]["status"] == "optimal"
    assert res["greedy"]["gapToReference"] >= 0
    ver = verify_file(str(path))
    assert ver["fingerprintMatches"] and ver["greedy"]["violations"] == []


def test_compare_rechecks_browser_allocations_and_reports_gaps_and_utilisation(tmp_path):
    from starthread_pipeline.alloc.compare import compare_file, table
    from starthread_pipeline.alloc.scenario import allocation_to_json, problem_to_json

    p = toy(gw_cap=(2.0, 2.0))
    g = solve_greedy(p)
    doc = {
        "schema": 1,
        "meta": {"assumptionSet": "test", "modelVersion": "t"},
        "problem": problem_to_json(p),
        "allocations": {"greedy": allocation_to_json(g)},
        "browserResults": {"greedy": {"objective": g.objective(p), "jain": g.jain(p), "violations": []}},
    }
    path = tmp_path / "toy.json"
    path.write_text(json.dumps(doc))
    r = compare_file(path, time_limit_s=30)
    assert r["browser"]["greedy"]["reproduces"] is True
    assert r["browser"]["greedy"]["violations"] == []
    assert r["greedy"]["objective"] == pytest.approx(4.0)
    assert 0 <= r["greedy"]["gapToReference"] <= 1
    assert r["reference"]["status"] == "optimal"
    u = r["greedy"]["utilisation"]
    assert 0 < u["gatewayCapacityInReach"] <= 1 and 0 < u["beamsCarrying"] <= 1
    assert u["gatewaysInReach"] == 2 and u["gatewaysSaturated"] == 2  # the binding-gateway toy saturates both
    assert 0 <= r["referenceMaxMin"]["minServedFraction"] <= 1
    md = table([r])
    assert md.count("| toy |") == 1 and "violations" not in md
    # a wrong claim is caught, not trusted
    doc["browserResults"]["greedy"]["objective"] = 99.0
    path.write_text(json.dumps(doc))
    assert compare_file(path, time_limit_s=30)["browser"]["greedy"]["reproduces"] is False


def test_dense_and_sparse_scenarios_read_the_same_problem_and_share_a_fingerprint(tmp_path):
    from starthread_pipeline.alloc.scenario import (
        allocation_from_json,
        allocation_to_json,
        compact_file,
        fingerprint,
        problem_from_json,
        problem_to_json,
    )

    p = toy(laser=[(2, 0, 5.0)])
    g = solve_greedy(p)
    dense = {
        "counts": {"cells": p.C, "satellites": p.S, "gateways": p.G},
        "demand": p.demand.tolist(),
        "weight": p.weight.tolist(),
        "beams": p.beams.tolist(),
        "beamCap": p.beam_cap.tolist(),
        "background": p.background.tolist(),
        "gwCap": p.gw_cap.tolist(),
        "elig": p.elig.astype(int).ravel().tolist(),
        "feeder": p.feeder.astype(int).ravel().tolist(),
        "laser": [{"from": u, "to": v, "cap": c} for u, v, c in p.laser],
        "tdm": p.tdm,
        "maxHops": p.max_hops,
    }
    dense_alloc = {
        "a": g.a.ravel().tolist(),
        "b": g.b.ravel().tolist(),
        "y": g.y.ravel().tolist(),
        "f": [{"from": u, "to": v, "flow": fl} for (u, v), fl in g.f.items()],
    }
    sparse = problem_to_json(p)
    assert "eligRows" in sparse and sparse["laser"] == [[2, 0, 5.0]]
    q = problem_from_json(sparse)
    assert (q.elig == p.elig).all() and (q.feeder == p.feeder).all() and q.laser == p.laser
    assert fingerprint(dense) == fingerprint(sparse)
    back = allocation_from_json(allocation_to_json(g), p)
    assert np.allclose(back.a, g.a) and np.allclose(back.b, g.b) and np.allclose(back.y, g.y) and back.f == g.f
    path = tmp_path / "dense.json"
    path.write_text(json.dumps({"schema": 1, "meta": {}, "problem": dense, "allocations": {"greedy": dense_alloc}}))
    info = compact_file(str(path))
    doc = json.loads(path.read_text())
    assert doc["schema"] == 3 and "eligRows" in doc["problem"] and info["bytesAfter"] < info["bytesBefore"]
    assert allocation_from_json(doc["allocations"]["greedy"], p).objective(p) == pytest.approx(g.objective(p))


def test_sensitivity_table_reports_a_sign_flip_as_such(tmp_path):
    from starthread_pipeline.alloc.compare import sensitivity_table

    doc = {
        "region": "toy",
        "assumptionSets": [
            {
                "assumptionSet": "a",
                "visible": 3,
                "eligible": 2,
                "feasible": 2,
                "allocated": 1,
                "regionServedFraction": 0.5,
                "gatewaysUsed": 1,
            },
            {
                "assumptionSet": "b",
                "visible": 3,
                "eligible": 1,
                "feasible": 1,
                "allocated": 1,
                "regionServedFraction": 0.4,
                "gatewaysUsed": 1,
            },
        ],
        "extents": [
            {"label": "as modeled", "cells": 1, "backgroundCells": 1, "allocated": 1, "regionServedFraction": 0.5}
        ],
        "interventions": {
            "lowerMask": {
                "rows": [{"assumptionSet": "a", "deltaPp": 0.0}, {"assumptionSet": "b", "deltaPp": 1.5}],
                "robust": False,
            },
            "disableTopGateway": None,
            "doubleDemand": {
                "rows": [{"assumptionSet": "a", "deltaPp": -2.0}, {"assumptionSet": "b", "deltaPp": -1.0}],
                "robust": True,
            },
        },
    }
    path = tmp_path / "sensitivity-toy.json"
    path.write_text(json.dumps(doc))
    md = sensitivity_table([path])
    assert "sign differs across sets" in md and "same sign under every set" in md and "no routed gateway" in md
    assert md.count("| toy |") == 1 and "| b |" in md


def test_maxmin_floor_ignores_unreachable_cells_and_breaks_ties_by_throughput():
    # cell 3 has demand but no eligible satellite: it must not pin the floor at zero
    elig = [[1, 1, 0], [1, 1, 1], [1, 0, 1], [0, 0, 0]]
    p = toy(gw_cap=(3.0, 3.0), elig=elig)
    from starthread_pipeline.alloc.reference import reachable_cells

    assert reachable_cells(p) == [0, 1, 2]
    fair, status = solve_reference(p, objective="maxmin")
    assert status == "optimal" and not check_conservation(p, fair)
    served = fair.served / p.demand
    assert served[:3].min() > 0.0 and served[3] == 0.0
    assert fair.objective(p) > 0.0  # the tie-break carries traffic beyond the floor


def test_reference_releases_beams_it_does_not_use():
    p = toy(gw_cap=(2.0, 2.0))
    ref, _ = solve_reference(p)
    assert ref.b.sum() == pytest.approx((ref.a > 1e-9).sum())


def test_link_rate_caps_each_link_in_every_solver_and_the_checker():
    """ADR-017: a link at rate r carries at most beam_cap · r / share; one cell, one satellite, plenty of gateway."""
    from starthread_pipeline.alloc.scenario import problem_from_json, problem_to_json

    def one(rate):
        p = toy(gw_cap=(100.0, 100.0), demand=(10,), weight=(1,), beams=(1,), beam_cap=8.0, elig=[[True]])
        p.rate = None if rate is None else np.array([[rate]])
        return p

    for solve in (solve_greedy, solve_demand_aware, lambda p: solve_reference(p)[0]):
        assert solve(one(None)).served[0] == pytest.approx(8.0)
        al = solve(one(0.5))
        assert al.served[0] == pytest.approx(4.0)
        assert check_conservation(one(0.5), al) == []
    # the checker catches traffic above the link's rate
    full = solve_greedy(one(None))
    assert "traffic without assigned beam or above per-beam share" in check_conservation(one(0.5), full)
    # and the rate survives a scenario file
    q = problem_from_json(problem_to_json(one(0.5)))
    assert q.rate is not None and q.rate[0, 0] == pytest.approx(0.5)


def test_widest_equal_hop_path_at_shared_feeder():
    from starthread_pipeline.alloc.greedy import _State

    edges = [(3, 1, 1), (3, 2, 8), (1, 0, 10), (2, 0, 10)]
    for laser in [edges, edges[::-1]]:
        p = toy(beams=(2, 2, 2, 2), background=(0, 0, 0, 0), laser=laser)
        p.feeder = np.zeros((4, 2), dtype=bool)
        p.feeder[0, 0] = True
        state = _State(p)
        route = state.best_path(3)
        assert route == ([(3, 2), (2, 0)], 0, 8)
        state.commit(3, *route)
        assert state.best_path(3)[2] == 1
        p.max_hops = 1
        assert state.best_path(3) is None
