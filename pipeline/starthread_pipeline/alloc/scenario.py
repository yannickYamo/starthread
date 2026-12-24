"""Reproducible scenario files: one JSON holds a slot's problem, the metadata that produced it (model
version, assumption set, fleet snapshot, region, what-ifs) and, after solving, each solver's objective and the
checker's verdict. The browser exports the same shape, so a result seen on screen can be re-solved here, compared
with the reference, and checked by an independent implementation of the constraints.

  uv run python -m starthread_pipeline.alloc.scenario solve  scenario.json   # greedy, demand-aware, reference
  uv run python -m starthread_pipeline.alloc.scenario verify scenario.json   # re-check embedded allocations
  uv run python -m starthread_pipeline.alloc.scenario compact scenario.json  # rewrite a dense (schema 1) file sparsely
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import time

import numpy as np

from .greedy import solve_demand_aware, solve_greedy
from .model import Allocation, Problem, check_conservation
from .reference import solve_reference

SCHEMA = 3


def _rows_to_matrix(rows: list[list[int]], n_cols: int) -> np.ndarray:
    m = np.zeros((len(rows), n_cols), dtype=bool)
    for r, cols in enumerate(rows):
        m[r, cols] = True
    return m


def _matrix_to_rows(m: np.ndarray) -> list[list[int]]:
    return [np.flatnonzero(row).tolist() for row in m]


def _triples(m: np.ndarray) -> list[list]:
    r, c = np.nonzero(m)
    return [[int(i), int(j), float(m[i, j])] for i, j in zip(r, c, strict=True)]


def problem_from_json(d: dict) -> Problem:
    """Schema 2 (sparse index lists and triples) or the dense schema 1 the first exports used."""
    C, S, G = d["counts"]["cells"], d["counts"]["satellites"], d["counts"]["gateways"]
    share = None
    rate = None
    if "eligRows" in d:
        elig = _rows_to_matrix(d["eligRows"], S)
        if d.get("shareRows") is not None:
            share = np.zeros((C, S))
            for c, (cols, ks) in enumerate(zip(d["eligRows"], d["shareRows"], strict=True)):
                share[c, cols] = ks
        if d.get("rateRows") is not None:
            rate = np.ones((C, S))
            for c, (cols, rs) in enumerate(zip(d["eligRows"], d["rateRows"], strict=True)):
                rate[c, cols] = rs
        feeder = _rows_to_matrix(d["feederRows"], G)
        laser = [(int(u), int(v), float(cap)) for u, v, cap in d["laser"]]
    else:
        elig = np.array(d["elig"], dtype=bool).reshape(C, S)
        feeder = np.array(d["feeder"], dtype=bool).reshape(S, G)
        laser = [(e["from"], e["to"], float(e["cap"])) for e in d["laser"]]
    return Problem(
        np.array(d["demand"], float),
        np.array(d["weight"], float),
        np.array(d["beams"]),
        np.array(d["beamCap"], float),
        np.array(d["background"], float),
        np.array(d["gwCap"], float),
        elig,
        feeder,
        laser,
        tdm=int(d.get("tdm", 1)),
        max_hops=int(d["max_hops"] if "max_hops" in d else d["maxHops"]),
        share=share,
        max_beams_per_cell=float("inf") if d.get("maxBeamsPerCell") is None else float(d["maxBeamsPerCell"]),
        feeder_cap=None if d.get("feederCap") is None else np.array(d["feederCap"], float),
        rate=rate,
    )


def problem_to_json(p: Problem) -> dict:
    return {
        "counts": {"cells": p.C, "satellites": p.S, "gateways": p.G},
        "demand": p.demand.tolist(),
        "weight": p.weight.tolist(),
        "beams": p.beams.tolist(),
        "beamCap": p.beam_cap.tolist(),
        "background": p.background.tolist(),
        "gwCap": p.gw_cap.tolist(),
        "eligRows": _matrix_to_rows(p.elig),
        "feederRows": _matrix_to_rows(p.feeder),
        "laser": [[u, v, cap] for (u, v, cap) in p.laser],
        "tdm": p.tdm,
        "maxHops": p.max_hops,
        # schema 3 fields only when used, so a problem without them keeps its schema-2 fingerprint
        **(
            {"shareRows": [p.share[c, np.flatnonzero(p.elig[c])].tolist() for c in range(p.C)]}
            if p.share is not None
            else {}
        ),
        **({"maxBeamsPerCell": p.max_beams_per_cell} if np.isfinite(p.max_beams_per_cell) else {}),
        **({"feederCap": p.feeder_cap.tolist()} if p.feeder_cap is not None else {}),
        **(
            {"rateRows": [p.rate[c, np.flatnonzero(p.elig[c])].tolist() for c in range(p.C)]}
            if p.rate is not None
            else {}
        ),
    }


def allocation_to_json(al: Allocation) -> dict:
    return {
        "a": _triples(al.a),
        "b": [[i, j] for i, j, _ in _triples(al.b)],
        "y": _triples(al.y),
        "f": [[u, v, fl] for (u, v), fl in al.f.items() if fl > 0],
    }


def allocation_from_json(d: dict, p: Problem) -> Allocation:
    A = np.zeros((p.C, p.S))
    B = np.zeros((p.C, p.S))
    Y = np.zeros((p.S, p.G))
    if isinstance(d["a"], list) and (len(d["a"]) == 0 or isinstance(d["a"][0], list)):
        for c, s_, v in d["a"]:
            A[c, s_] = v
        for c, s_ in d["b"]:
            B[c, s_] = 1.0
        for s_, g, v in d["y"]:
            Y[s_, g] = v
        F = {(int(u), int(v)): float(fl) for u, v, fl in d["f"]}
    else:
        A = np.array(d["a"], float).reshape(p.C, p.S)
        B = np.array(d["b"], float).reshape(p.C, p.S)
        Y = np.array(d["y"], float).reshape(p.S, p.G)
        F = {(e["from"], e["to"]): float(e["flow"]) for e in d["f"]}
    return Allocation(A, B, Y, F)


def compact_file(path: str) -> dict:
    """Rewrite a scenario in schema 2 (sparse), allocations included; the problem is unchanged, so its fingerprint is."""
    with open(path) as fh:
        doc = json.load(fh)
    p = problem_from_json(doc["problem"])
    before = os.path.getsize(path)
    doc["problem"] = problem_to_json(p)
    doc["allocations"] = {
        k: allocation_to_json(allocation_from_json(v, p)) for k, v in doc.get("allocations", {}).items()
    }
    doc["schema"] = SCHEMA
    with open(path, "w") as fh:
        json.dump(doc, fh, separators=(",", ":"))
    return {"bytesBefore": before, "bytesAfter": os.path.getsize(path), "fingerprint": fingerprint(doc["problem"])}


def fingerprint(problem_json: dict) -> str:
    """SHA-256 of the canonical (schema 2) problem, so dense and sparse files of one slot share a fingerprint."""
    canonical = problem_to_json(problem_from_json(problem_json))
    return hashlib.sha256(json.dumps(canonical, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:16]


def solve_file(path: str, time_limit_s: float = 60.0) -> dict:
    with open(path) as fh:
        doc = json.load(fh)
    p = problem_from_json(doc["problem"])
    results = {}
    t0 = time.perf_counter()
    g = solve_greedy(p)
    results["greedy"] = {
        "objective": g.objective(p),
        "jain": g.jain(p),
        "violations": check_conservation(p, g),
        "seconds": time.perf_counter() - t0,
    }
    t0 = time.perf_counter()
    d = solve_demand_aware(p)
    results["demandAware"] = {
        "objective": d.objective(p),
        "jain": d.jain(p),
        "violations": check_conservation(p, d),
        "seconds": time.perf_counter() - t0,
    }
    t0 = time.perf_counter()
    r, status = solve_reference(p, time_limit_s=time_limit_s)
    results["reference"] = {
        "objective": r.objective(p),
        "jain": r.jain(p),
        "violations": check_conservation(p, r),
        "status": status,
        "seconds": time.perf_counter() - t0,
    }
    ref = results["reference"]["objective"]
    for k in ("greedy", "demandAware"):
        results[k]["gapToReference"] = (ref - results[k]["objective"]) / ref if ref > 0 else 0.0
    doc["results"] = results
    doc["fingerprint"] = fingerprint(doc["problem"])
    doc["solvedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    with open(path, "w") as fh:
        json.dump(doc, fh, indent=1)
    return results


def verify_file(path: str) -> dict:
    with open(path) as fh:
        doc = json.load(fh)
    p = problem_from_json(doc["problem"])
    out = {"fingerprintMatches": fingerprint(doc["problem"]) == doc.get("fingerprint")}
    for name, al in doc.get("allocations", {}).items():
        a = allocation_from_json(al, p)
        out[name] = {"objective": a.objective(p), "violations": check_conservation(p, a)}
    return out


def main(argv: list[str]) -> int:
    if len(argv) < 2 or argv[0] not in ("solve", "verify", "compact"):
        print(__doc__)
        return 2
    fn = {"solve": solve_file, "verify": verify_file, "compact": compact_file}[argv[0]]
    res = fn(argv[1])
    print(json.dumps(res, indent=1, default=float))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
