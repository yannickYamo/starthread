"""Solver comparison on exported scenarios: the browser's greedy and demand-aware allocations are
re-checked by the independent checker and re-solved here, and the reference optimum is computed under the same
feasible set (hop limit, beam occupancy, feeder, laser and gateway capacities) and the same objective, so each gap
is an optimality gap and nothing else. The max-min reference is reported in its own column and never compared to
the throughput results. Utilisation is capacity actually used by the allocation, not a solver property.

  uv run python -m starthread_pipeline.alloc.compare scenarios/*.json              # markdown table on stdout
  uv run python -m starthread_pipeline.alloc.compare scenarios/*.json --json out   # plus one JSON per scenario
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

from .greedy import solve_demand_aware, solve_greedy
from .model import Allocation, Problem, check_conservation
from .reference import reachable_cells, solve_reference
from .scenario import allocation_from_json, fingerprint, problem_from_json

REPRO_TOL = 1e-6
DEMAND_AWARE_ITERS = 40  # the same budget the browser export uses


def utilisation(p: Problem, al: Allocation) -> dict:
    """Shares of the capacity the slot could actually use. Beams: beams carrying traffic over the beams of satellites
    that can serve a cell (an occupied beam with no traffic is a solver tie, not use). Satellite capacity: carried
    traffic including background over the same satellites. Gateways: flow over the capacity of the gateways some
    satellite of the problem sees (the others are out of reach, not idle), and how many of those are saturated."""
    usable = p.elig.any(axis=0)
    beams_total = float(p.beams[usable].sum())
    cap_total = float((p.beams * p.beam_cap)[usable].sum())
    in_reach = p.feeder.any(axis=0)
    gw_total = float(p.gw_cap[in_reach].sum())
    gw_flow = al.y.sum(axis=0)
    carried = al.a.sum(axis=0) + p.background
    return {
        # beams in use: a carrying link shared k ways is 1/k of a beam (ADR-016); with every share = tdm this is the
        # old count of carrying links over tdm × beams
        "beamsCarrying": float(((al.a > REPRO_TOL) / p.link_share).sum()) / beams_total if beams_total else 0.0,
        "satelliteCapacity": float(carried[usable].sum()) / cap_total if cap_total else 0.0,
        "backgroundShare": float(p.background[usable].sum()) / cap_total if cap_total else 0.0,
        "gatewayCapacityInReach": float(gw_flow.sum()) / gw_total if gw_total else 0.0,
        "gatewaysInReach": int(in_reach.sum()),
        "gatewaysSaturated": int(((gw_flow >= 0.99 * p.gw_cap) & (p.gw_cap > 0) & in_reach).sum()),
    }


def floor(p: Problem, al: Allocation) -> float:
    """The least-served fraction over the cells that can be served at all (max-min's own objective)."""
    cells = reachable_cells(p)
    return float(np.min(al.served[cells] / p.demand[cells])) if cells else 0.0


def reach(p: Problem) -> dict:
    cells = reachable_cells(p)
    wanting = int(((p.demand > 0) & (p.weight > 0)).sum())
    return {"reachableCells": len(cells), "unreachableCells": wanting - len(cells)}


def summarise(p: Problem, al: Allocation, seconds: float | None, **extra) -> dict:
    return {
        "objective": al.objective(p),
        "jain": al.jain(p),
        "servedCells": int((al.served > REPRO_TOL).sum()),
        "violations": check_conservation(p, al),
        "utilisation": utilisation(p, al),
        "seconds": seconds,
        **extra,
    }


def timed(fn):
    t0 = time.perf_counter()
    out = fn()
    return out, time.perf_counter() - t0


def compare_file(path: Path, time_limit_s: float, rerun_heuristics: bool = False) -> dict:
    doc = json.loads(path.read_text())
    p = problem_from_json(doc["problem"])
    res: dict = {
        "scenario": path.stem,
        "meta": doc["meta"],
        "fingerprint": fingerprint(doc["problem"]),
        "counts": {**doc["problem"]["counts"], "laserEdges": len(p.laser), "maxHops": p.max_hops},
        "demandMbps": float(p.demand.sum()),
        "weightedDemand": float((p.weight * p.demand).sum()),
    }
    # 1. the browser's own allocations, re-checked by this independent checker
    res["browser"] = {}
    for name, al_json in doc.get("allocations", {}).items():
        al = allocation_from_json(al_json, p)
        claimed = doc.get("browserResults", {}).get(name, {}).get("objective")
        res["browser"][name] = summarise(
            p,
            al,
            0.0,
            claimedObjective=claimed,
            reproduces=claimed is not None and abs(claimed - al.objective(p)) < 1e-3,
        )
    # 2. the heuristics: the browser's own allocations (already re-checked above) unless asked to re-run them here.
    # The Python greedy is a pure-Python reference implementation, about 10^3 times slower than the TypeScript one on a
    # regional slot (Paris: 934 s against about 1 s), and it reproduces the browser's objective; re-running it adds
    # no evidence the independent checker does not already give.
    for name in ("greedy", "demandAware"):
        if name not in res["browser"] and not rerun_heuristics and name == "demandAware":
            # a country export carries the greedy and Puchol's priorities, not the demand-aware search; its pure-Python
            # re-run takes hours at country size, so it is skipped unless asked for
            res[name] = None
            continue
        if rerun_heuristics or name not in res["browser"]:
            fn = (
                (lambda: solve_greedy(p))
                if name == "greedy"
                else (lambda: solve_demand_aware(p, iters=DEMAND_AWARE_ITERS))
            )
            al, secs = timed(fn)
            res[name] = summarise(p, al, secs, source="python")
        else:
            al = allocation_from_json(doc["allocations"][name], p)
            res[name] = summarise(p, al, None, source="browser")
    # 3. the reference under the same objective, then max-min in its own column
    (r, status), rs = timed(lambda: solve_reference(p, time_limit_s=time_limit_s))
    res["reference"] = summarise(p, r, rs, status=status)
    ref = res["reference"]["objective"] if status == "optimal" and not res["reference"]["violations"] else 0
    for k in ("greedy", "demandAware"):
        if res[k] is not None:
            res[k]["gapToReference"] = (ref - res[k]["objective"]) / ref if ref > 0 else None
    for v in res["browser"].values():
        v["gapToReference"] = (ref - v["objective"]) / ref if ref > 0 else None
    (m, mstatus), ms = timed(lambda: solve_reference(p, time_limit_s=time_limit_s, objective="maxmin"))
    res["referenceMaxMin"] = summarise(p, m, ms, status=mstatus, minServedFraction=floor(p, m), **reach(p))
    return res


def secs(x: dict) -> str:
    return "browser" if x["seconds"] is None else f"{x['seconds']:.2f}"


def table(rows: list[dict]) -> str:
    head = (
        "| Scenario | Cells / sats / gateways / laser edges | Browser greedy reproduces | Greedy obj (gap) | "
        "Demand-aware obj (gap) | Reference obj (status) | Jain g / d / r | Beams carrying g / r | Gateways in reach: util. g / r, saturated | "
        "Runtime g / d / r (s) | Max-min floor (own objective) |\n"
    )
    head += "|" + " --- |" * 11 + "\n"
    out = head
    for r in rows:
        c = r["counts"]
        g, d, ref, mm = r["greedy"], r["demandAware"], r["reference"], r["referenceMaxMin"]
        bg = r["browser"].get("greedy", {})
        gap = lambda x: "n/a" if x.get("gapToReference") is None else f"{100 * x['gapToReference']:.1f} %"  # noqa: E731
        viol = " **violations**" if any(x["violations"] for x in (g, d, ref, mm) if x is not None) else ""
        dobj = "—" if d is None else f"{d['objective']:.0f} ({gap(d)})"
        djain = "—" if d is None else f"{d['jain']:.2f}"
        dsecs = "—" if d is None else secs(d)
        out += (
            f"| {r['scenario']} | {c['cells']} / {c['satellites']} / {c['gateways']} / {c['laserEdges']} | "
            f"{'yes' if bg.get('reproduces') else 'no'} | {g['objective']:.0f} ({gap(g)}) | {dobj} | "
            f"{ref['objective']:.0f} ({ref['status']}){viol} | {g['jain']:.2f} / {djain} / {ref['jain']:.2f} | "
            f"{100 * g['utilisation']['beamsCarrying']:.1f} % / {100 * ref['utilisation']['beamsCarrying']:.1f} % | "
            f"{g['utilisation']['gatewaysInReach']}: {100 * g['utilisation']['gatewayCapacityInReach']:.0f} % / "
            f"{100 * ref['utilisation']['gatewayCapacityInReach']:.0f} %, {g['utilisation']['gatewaysSaturated']} | "
            f"{secs(g)} / {dsecs} / {ref['seconds']:.1f} | {100 * mm['minServedFraction']:.1f} % over {mm['reachableCells']} reachable cells, {mm['unreachableCells']} unreachable ({mm['status']}) |\n"
        )
    return out


def sensitivity_table(paths: list[Path]) -> str:
    """The browser's sensitivity reports (`docs/evidence/sensitivity-<region>.json`) as one table: the ladder under
    each assumption set, the region extents, and each what-if's effect with its robustness verdict."""
    out = (
        "| Region | Set | Visible / eligible / feasible / allocated | Region served | Gateways used | "
        "Extents (served, allocated) | Lower mask 5° | Disable top gateway | Double demand |\n"
    )
    out += "|" + " --- |" * 9 + "\n"

    def pct(x):
        return "n/a" if x is None else f"{100 * x:.1f} %"

    def effect(iv):
        if iv is None:
            return "no routed gateway"
        rows = ", ".join(
            f"{r['assumptionSet']}: {r['deltaPp']:+.1f} pp" if r["deltaPp"] is not None else "n/a" for r in iv["rows"]
        )
        return f"{rows} ({'same sign under every set' if iv['robust'] else 'sign differs across sets'})"

    for path in paths:
        d = json.loads(path.read_text())
        ext = "; ".join(f"{e['label']}: {pct(e['regionServedFraction'])}, {e['allocated']}" for e in d["extents"])
        for i, row in enumerate(d["assumptionSets"]):
            first = i == 0
            out += (
                f"| {d['region'] or path.stem if first else ''} | {row['assumptionSet']} | "
                f"{row['visible']} / {row['eligible']} / {row['feasible']} / {row['allocated']} | "
                f"{pct(row['regionServedFraction'])} | {row['gatewaysUsed']} | {ext if first else ''} | "
                f"{effect(d['interventions']['lowerMask']) if first else ''} | "
                f"{effect(d['interventions']['disableTopGateway']) if first else ''} | "
                f"{effect(d['interventions']['doubleDemand']) if first else ''} |\n"
            )
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("scenarios", nargs="+", type=Path)
    ap.add_argument("--time-limit", type=float, default=120.0, help="seconds per reference solve")
    ap.add_argument("--json", type=Path, help="directory for one result JSON per scenario")
    ap.add_argument("--rerun-heuristics", action="store_true", help="re-run greedy and demand-aware in Python (slow)")
    ap.add_argument("--sensitivity", type=Path, nargs="*", help="sensitivity JSON files to tabulate after the solvers")
    a = ap.parse_args(argv)
    rows = []
    for path in a.scenarios:
        r = compare_file(path, a.time_limit, a.rerun_heuristics)
        rows.append(r)
        if a.json:
            a.json.mkdir(parents=True, exist_ok=True)
            (a.json / f"{path.stem}.json").write_text(json.dumps(r, indent=1, default=float) + "\n")
        print(
            f"{r['scenario']}: reference {r['reference']['status']} in {r['reference']['seconds']:.1f} s",
            file=sys.stderr,
        )
    print(table(rows))
    if a.sensitivity:
        print()
        print(sensitivity_table(a.sensitivity))
    return 0


if __name__ == "__main__":
    sys.exit(main())
