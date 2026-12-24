"""Shared allocation inputs, outputs and independent feasibility checks (ADR-005 and ADR-016)."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np


@dataclass
class Problem:
    """A single 15-second slot of the allocation problem.

    cells:    C demand cells.  demand[c] (units), weight[c] (priority ≥ 0)
    sats:     S satellites.    beams[s] (count), beam_cap[s] (units per beam), background[s] (units already carried)
    gateways: G gateways.      gw_cap[g] (units)
    elig:     C×S bool         cell c may be served by sat s (mask, GSO arc, footprint)
    feeder:   S×G bool         sat s sees gateway g (direct feeder)
    laser:    list of (s_from, s_to, cap) directed edges; hops ≤ max_hops
    tdm:      k, max cells one beam may serve in a slot (each at beam_cap/k); the default share of every link
    share:    C×S float, optional (ADR-016): how many cells one beam serves on link (c, s), TDM × beam spread; traffic
              on the link ≤ beam_cap/share and it occupies 1/share of a beam. Absent: tdm on every eligible link.
    max_beams_per_cell: at most this many beams on one cell (inf = uncapped)
    feeder_cap: S float, optional: what satellite s's own feeder antennas send down over all its gateways
    rate:     C×S float in (0, 1], optional (ADR-017): the link's beam rate over the ceiling, from the link budget;
              traffic on the link ≤ beam_cap·rate/share. Absent: 1 on every link.
    """

    demand: np.ndarray
    weight: np.ndarray
    beams: np.ndarray
    beam_cap: np.ndarray
    background: np.ndarray
    gw_cap: np.ndarray
    elig: np.ndarray
    feeder: np.ndarray
    laser: list[tuple[int, int, float]] = field(default_factory=list)
    tdm: int = 1
    max_hops: int = 2
    share: np.ndarray | None = None
    max_beams_per_cell: float = float("inf")
    feeder_cap: np.ndarray | None = None
    rate: np.ndarray | None = None

    @property
    def link_share(self) -> np.ndarray:
        """C×S shares, 1 off the eligible links (where they are never used) so divisions stay finite."""
        if self.share is None:
            return np.where(self.elig, float(self.tdm), 1.0)
        return np.where(self.elig, np.maximum(self.share, 1.0), 1.0)

    @property
    def link_cap(self) -> np.ndarray:
        """C×S: the most one beam carries for the cell on each link, beam_cap · rate / share."""
        cap = self.beam_cap[None, :] / self.link_share
        return cap if self.rate is None else cap * np.where(self.elig, self.rate, 1.0)

    @property
    def C(self):
        return len(self.demand)

    @property
    def S(self):
        return len(self.beams)

    @property
    def G(self):
        return len(self.gw_cap)

    def sat_capacity(self, s: int) -> float:
        return float(self.beams[s] * self.beam_cap[s] - self.background[s])


@dataclass
class Allocation:
    a: np.ndarray  # C×S traffic
    b: np.ndarray  # C×S beam assignment (0/1)
    y: np.ndarray  # S×G direct feeder flow
    f: dict[tuple[int, int], float]  # laser edge flows

    @property
    def served(self) -> np.ndarray:
        return self.a.sum(axis=1)

    def objective(self, p: Problem) -> float:
        return float((p.weight * np.minimum(p.demand, self.served)).sum())

    def jain(self, p: Problem) -> float:
        x = self.served / np.maximum(p.demand, 1e-9)
        n = len(x)
        return float(x.sum() ** 2 / (n * (x * x).sum())) if (x * x).sum() > 0 else 0.0


def check_conservation(p: Problem, al: Allocation, tol: float = 1e-6) -> list[str]:
    """Return a list of violated constraints (empty = feasible). Used by tests and by the UI's provenance panel."""
    bad = []
    a, b, y = al.a, al.b, al.y
    if a.shape != p.elig.shape or b.shape != p.elig.shape or y.shape != p.feeder.shape:
        return ["allocation dimensions"]
    if any(not np.isfinite(x).all() or (x < -tol).any() for x in (a, b, y, np.array(list(al.f.values())))):
        return ["invalid allocation value"]
    if (np.minimum(abs(b), abs(1.0 - b)) > tol).any():
        return ["nonbinary beam assignment"]
    if al.f.keys() - {(u, v) for u, v, _ in p.laser}:
        return ["unknown laser edge"]
    if (al.served > p.demand + tol).any():
        bad.append("served > demand")
    if ((b > 0) & ~p.elig).any():
        bad.append("beam on ineligible link")
    k = p.link_share
    if (a > p.link_cap * b + tol).any():
        bad.append("traffic without assigned beam or above per-beam share")
    if ((b / k).sum(axis=0) > p.beams + tol).any():
        bad.append("beam occupancy exceeded")
    if (b.sum(axis=1) > p.max_beams_per_cell + tol).any():
        bad.append("beams per cell exceeded")
    carried = a.sum(axis=0) + p.background
    if (carried > p.beams * p.beam_cap + tol).any():
        bad.append("satellite capacity exceeded (incl. background)")
    return bad + _check_routing(p, al, carried, tol)


def _check_routing(p: Problem, al: Allocation, carried: np.ndarray, tol: float) -> list[str]:
    """Traffic entering each satellite must leave through visible feeders or outgoing laser links."""
    bad = []
    y = al.y
    if ((y > 0) & ~p.feeder).any():
        bad.append("direct feeder without visibility")
    if p.feeder_cap is not None and (y.sum(axis=1) > p.feeder_cap + tol).any():
        bad.append("satellite feeder capacity exceeded")
    if (y.sum(axis=0) > p.gw_cap + tol).any():
        bad.append("gateway capacity exceeded")
    inflow = np.zeros(p.S)
    outflow = np.zeros(p.S)
    for u, v, cap in p.laser:
        fl = al.f.get((u, v), 0.0)
        if fl > cap + tol:
            bad.append(f"laser {u}->{v} over capacity")
        outflow[u] += fl
        inflow[v] += fl
    if (np.abs(carried + inflow - y.sum(axis=1) - outflow) > 1e-4).any():
        bad.append("flow not conserved at a satellite")
    return bad
