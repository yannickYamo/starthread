"""OR-Tools MIP reference for the shared formulation. Exact on toy and regional sizes.

The laser hop limit is encoded with a layered graph: a unit of traffic carried by satellite s starts in layer 0 and
each laser edge it takes moves it one layer up; a direct feeder may leave from any layer h ≤ max_hops, and there are
no edges out of the last layer. Flow per edge is the sum over layers, so edge capacities and conservation hold on the
real graph, and the solver sees exactly the feasible set the browser scheduler searches (fewest-hop routes of at most
max_hops laser edges). Two objectives are offered and never compared with each other: weighted throughput
(the plan's objective, also the heuristics') and weighted max-min fairness (maximise t such that every reachable cell
gets at least t of its demand, with throughput as a tie-break, a different question).
"""

from __future__ import annotations

import numpy as np
from ortools.linear_solver import pywraplp

from .model import Allocation, Problem

BEAM_RELEASE = 1e-7
MAXMIN_TIE_BREAK = 1e-3


def reachable_cells(p: Problem) -> list[int]:
    """Positive weighted demand with a structural route to ground before competing traffic is assigned."""
    reaches = (p.feeder & (p.gw_cap > 0)).any(axis=1)
    if p.feeder_cap is not None:
        reaches &= p.feeder_cap > 0
    for _ in range(p.max_hops):
        # Read the previous layer only. Edge order must not extend the hop limit.
        prior = reaches.copy()
        for u, v, cap in p.laser:
            if cap > 0 and prior[v]:
                reaches[u] = True
        if np.array_equal(prior, reaches):
            break
    usable = reaches & (p.beams * p.beam_cap > p.background)
    return np.flatnonzero((p.demand > 0) & (p.weight > 0) & p.elig[:, usable].any(axis=1)).tolist()


STATUS = {
    pywraplp.Solver.OPTIMAL: "optimal",
    pywraplp.Solver.FEASIBLE: "feasible",
    pywraplp.Solver.INFEASIBLE: "infeasible",
}


def _build(p: Problem, solver, objective: str):
    C, S, G, H = p.C, p.S, p.G, p.max_hops
    inf = solver.infinity()
    a = {(c, s): solver.NumVar(0, inf, f"a_{c}_{s}") for c in range(C) for s in range(S) if p.elig[c, s]}
    b = {(c, s): solver.BoolVar(f"b_{c}_{s}") for (c, s) in a}
    y = {
        (s, g, h): solver.NumVar(0, inf, f"y_{s}_{g}_{h}")
        for s in range(S)
        for g in range(G)
        if p.feeder[s, g]
        for h in range(H + 1)
    }
    f = {(u, v, h): solver.NumVar(0, cap, f"f_{u}_{v}_{h}") for (u, v, cap) in p.laser for h in range(H)}
    served, carried = _beam_constraints(p, solver, a, b)
    _routing_constraints(p, solver, carried, y, f)
    _set_objective(p, solver, served, b, objective)
    return a, b, y, f


def _beam_constraints(p: Problem, solver, a, b):
    """Link each area's served demand to its beam assignments and each satellite's total load."""
    C, S = p.C, p.S
    cells_of: list[list[int]] = [[] for _ in range(S)]
    for c, s in a:
        cells_of[s].append(c)
    x = {c: solver.NumVar(0, float(p.demand[c]), f"x_{c}") for c in range(C)}
    sats_of_cell: list[list[int]] = [[] for _ in range(C)]
    for c, s in a:
        sats_of_cell[c].append(s)
    for c in range(C):
        solver.Add(x[c] == sum(a[(c, s)] for s in sats_of_cell[c]))
    k = p.link_share
    cap = p.link_cap
    for (c, s), var in a.items():
        solver.Add(var <= float(cap[c, s]) * b[(c, s)])
    if np.isfinite(p.max_beams_per_cell):
        for c in range(C):
            solver.Add(sum(b[(c, s)] for s in sats_of_cell[c]) <= float(p.max_beams_per_cell))
    loads = []
    for s in range(S):
        solver.Add(sum(b[(c, s)] / float(k[c, s]) for c in cells_of[s]) <= float(p.beams[s]))
        carried = sum(a[(c, s)] for c in cells_of[s]) + float(p.background[s])
        solver.Add(carried <= float(p.beams[s] * p.beam_cap[s]))
        loads.append(carried)
    return x, loads


def _routing_constraints(p: Problem, solver, loads, y, f):
    """Build adjacency once so adding one layer costs O(edges) for the laser network."""
    S, G, H = p.S, p.G, p.max_hops
    gws_of: list[list[int]] = [[] for _ in range(S)]
    for s in range(S):
        gws_of[s] = [g for g in range(G) if p.feeder[s, g]]
    sats_of_gw: list[list[int]] = [[] for _ in range(G)]
    for s in range(S):
        for g in gws_of[s]:
            sats_of_gw[g].append(s)
    out_edges: list[list[int]] = [[] for _ in range(S)]
    in_edges: list[list[int]] = [[] for _ in range(S)]
    for u, v, _cap in p.laser:
        out_edges[u].append(v)
        in_edges[v].append(u)
    for s, carried in enumerate(loads):
        for h in range(H + 1):
            inflow = carried if h == 0 else sum(f[(u, s, h - 1)] for u in in_edges[s])
            direct = sum(y[(s, g, h)] for g in gws_of[s])
            outflow = sum(f[(s, v, h)] for v in out_edges[s]) if h < H else 0
            solver.Add(inflow == direct + outflow)
    for u, v, cap in p.laser:
        solver.Add(sum(f[(u, v, h)] for h in range(H)) <= cap)
    for g in range(G):
        solver.Add(sum(y[(s, g, h)] for s in sats_of_gw[g] for h in range(H + 1)) <= float(p.gw_cap[g]))
    if p.feeder_cap is not None:
        for s in range(S):
            if gws_of[s]:
                solver.Add(sum(y[(s, g, h)] for g in gws_of[s] for h in range(H + 1)) <= float(p.feeder_cap[s]))


def _set_objective(p: Problem, solver, x, b, objective: str):
    C = p.C
    throughput = sum(float(p.weight[c]) * x[c] for c in range(C))
    scale = max(float((p.weight * p.demand).sum()), 1.0)
    # An occupied beam that carries nothing is free to the solver, so beams are released with a penalty too small to
    # change any objective (1e-7 of the weighted demand, spread over every beam variable): occupancy then means use.
    release = (BEAM_RELEASE * scale / max(len(b), 1)) * sum(b.values())
    if objective == "throughput":
        solver.Maximize(throughput - release)
    elif objective == "maxmin":
        # The floor is over cells that can be served at all: a cell with demand but no eligible satellite would
        # otherwise pin t at 0 and say nothing about the rest. Throughput breaks ties at 1e-3 of t.
        t = solver.NumVar(0, 1, "t")
        for c in reachable_cells(p):
            solver.Add(x[c] >= t * float(p.demand[c]))
        solver.Maximize(t + (MAXMIN_TIE_BREAK / scale) * throughput - release)
    else:
        raise ValueError(f"unknown objective {objective}")


def solve_reference(
    p: Problem, solver_name: str = "SCIP", time_limit_s: float = 60.0, objective: str = "throughput"
) -> tuple[Allocation, str]:
    solver = pywraplp.Solver.CreateSolver(solver_name) or pywraplp.Solver.CreateSolver("CBC")
    if solver is None:
        raise RuntimeError("No MIP solver available")
    solver.SetTimeLimit(int(time_limit_s * 1000))
    a, b, y, f = _build(p, solver, objective)
    status = solver.Solve()
    A = np.zeros((p.C, p.S))
    B = np.zeros((p.C, p.S))
    Y = np.zeros((p.S, p.G))
    F: dict = {}
    if status in (pywraplp.Solver.OPTIMAL, pywraplp.Solver.FEASIBLE):
        for (c, s), v in a.items():
            A[c, s] = v.solution_value()
            B[c, s] = round(b[(c, s)].solution_value())
        for (s, g, _h), v in y.items():
            Y[s, g] += v.solution_value()
        for (u, v, _h), var in f.items():
            F[(u, v)] = F.get((u, v), 0.0) + var.solution_value()
    return Allocation(A, B, Y, F), STATUS.get(status, str(status))
