"""Greedy and demand-aware heuristics on the shared formulation.

Feeder routing: every unit a satellite carries (including background load) must leave via a
direct gateway or a laser path of ≤ max_hops edges to a satellite with a direct gateway.
Routing is greedy on residual capacities: fewest hops first, then the widest bottleneck.
This mirrors what the browser worker does.
"""

from __future__ import annotations

import numpy as np

from .model import Allocation, Problem


class InfeasibleError(Exception):
    pass


class _State:
    def __init__(self, p: Problem):
        self.p = p
        self.a = np.zeros((p.C, p.S))
        self.b = np.zeros((p.C, p.S))
        self.y = np.zeros((p.S, p.G))
        self.f: dict = {}
        self.adj = [[] for _ in range(p.S)]
        for u, v, cap in p.laser:
            self.adj[u].append((v, cap))
        self.gw_used = np.zeros(p.G)
        self.feeder_used = np.zeros(p.S)
        self.beams_used = np.zeros(p.S)  # in beams: a link shared k ways occupies 1/k
        self.cell_beams = np.zeros(p.C)
        self.k = p.link_share
        self.cap = p.link_cap  # per link: beam_cap · rate / share
        self.sat_used = np.zeros(p.S)  # traffic incl. background, counted against beams*beam_cap
        self.unmet = p.demand.astype(float).copy()

    def best_path(self, s: int):
        """(edges, gateway, bottleneck) for the fewest-hop, then widest, residual path from s to a gateway; or None."""
        p = self.p
        best = None
        frontier = [(s, [], float("inf"))]
        seen = {s}
        for hop in range(p.max_hops + 1):
            for node, edges, bn in frontier:
                for g in range(p.G):
                    if p.feeder[node, g]:
                        own = p.feeder_cap[node] - self.feeder_used[node] if p.feeder_cap is not None else float("inf")
                        res = min(bn, p.gw_cap[g] - self.gw_used[g], own)
                        if res > 1e-9 and (best is None or res > best[2]):
                            best = (edges, g, res)
            if best is not None or hop == p.max_hops:
                return best
            nxt = {}
            for node, edges, bn in frontier:
                u = node
                for v, cap in self.adj[u]:
                    if v not in seen:
                        res = min(bn, cap - self.f.get((u, v), 0.0))
                        if res > 1e-9 and (v not in nxt or res > nxt[v][2]):
                            nxt[v] = (v, [*edges, (u, v)], res)
            seen.update(nxt)
            frontier = list(nxt.values())
        return None

    def commit(self, s: int, edges, g: int, amount: float):
        for u, v in edges:
            self.f[(u, v)] = self.f.get((u, v), 0.0) + amount
        last = edges[-1][1] if edges else s
        self.y[last, g] += amount
        self.gw_used[g] += amount
        self.feeder_used[last] += amount

    def route_background(self):
        for s in range(self.p.S):
            amt = float(self.p.background[s])
            if amt <= 0:
                continue
            if amt > self.p.beams[s] * self.p.beam_cap[s] + 1e-9:
                raise InfeasibleError(f"background on sat {s} exceeds its capacity")
            while amt > 1e-9:
                r = self.best_path(s)
                if r is None:
                    raise InfeasibleError(f"background on sat {s} has no feeder path")
                edges, g, bn = r
                take = min(amt, bn)
                self.commit(s, edges, g, take)
                amt -= take
            self.sat_used[s] += float(self.p.background[s])

    def _open(self, c: int, s: int) -> bool:
        """Link (c, s) can take more: share not used, a beam fraction (and a cell beam) available, satellite room."""
        p = self.p
        if self.a[c, s] >= self.cap[c, s] - 1e-9:
            return False
        if self.b[c, s] == 0 and (
            self.beams_used[s] + 1 / self.k[c, s] > p.beams[s] + 1e-9
            or self.cell_beams[c] + 1 > p.max_beams_per_cell + 1e-9
        ):
            return False
        return self.sat_used[s] < p.beams[s] * p.beam_cap[s] - 1e-9

    def _room(self, c: int, s: int) -> float:
        p = self.p
        return min(self.unmet[c], self.cap[c, s] - self.a[c, s], p.beams[s] * p.beam_cap[s] - self.sat_used[s])

    def serve(self, order):
        p = self.p
        for c in order:
            stalled = set()
            while self.unmet[c] > 1e-9:
                cands = [s for s in range(p.S) if p.elig[c, s] and s not in stalled and self._open(c, s)]
                if not cands:
                    break
                s = max(cands, key=lambda s: p.beams[s] * p.beam_cap[s] - self.sat_used[s])
                want = self._room(c, s)
                r = self.best_path(s)
                if r is None:
                    stalled.add(s)
                    continue
                edges, g, bn = r
                take = min(want, bn)
                self.commit(s, edges, g, take)
                if self.b[c, s] == 0:
                    self.b[c, s] = 1
                    self.beams_used[s] += 1 / self.k[c, s]
                    self.cell_beams[c] += 1
                self.a[c, s] += take
                self.sat_used[s] += take
                self.unmet[c] -= take

    def allocation(self) -> Allocation:
        return Allocation(self.a, self.b, self.y, self.f)


def solve_greedy(p: Problem, order=None) -> Allocation:
    st = _State(p)
    st.route_background()
    st.serve(order if order is not None else sorted(range(p.C), key=lambda c: -(p.weight[c] * p.demand[c])))
    return st.allocation()


def solve_demand_aware(p: Problem, iters: int = 200, seed: int = 0) -> Allocation:
    """Greedy start, then randomized re-orderings biased toward weighted unmet demand; keep the best. Deterministic by seed."""
    best = solve_greedy(p)
    best_obj = best.objective(p)
    rng = np.random.default_rng(seed)
    for _ in range(iters):
        unmet = p.demand - best.served
        order = sorted(
            range(p.C), key=lambda c: -(p.weight[c] * (unmet[c] + 0.1 * p.demand[c]) * rng.uniform(0.5, 1.5))
        )
        cand = solve_greedy(p, order)
        obj = cand.objective(p)
        if obj > best_obj + 1e-9:
            best, best_obj = cand, obj
    return best
