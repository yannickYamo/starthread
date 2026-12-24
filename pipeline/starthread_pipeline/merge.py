"""Merge GP (inventory) and SupGP (accuracy) element sets by NORAD id, with provenance.

Rule: GP is the inventory. For each id in GP, use the SupGP record when its epoch is
newer or equal (source=supgp), else keep GP (source=gp). Ids only in SupGP are kept
(source=supgp-only); ids only in GP are kept (source=gp-only). Counts are returned so
the manifest can publish completeness evidence on every run.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime

SOURCE_CODES = {"gp": 0, "supgp": 1, "supgp-only": 2, "gp-only": 3}


def _epoch(r: dict) -> datetime:
    return datetime.fromisoformat(r["EPOCH"])


def merge(gp: Iterable[dict], supgp: Iterable[dict]) -> tuple[list[dict], dict]:
    g = {r["NORAD_CAT_ID"]: r for r in gp}
    s = {r["NORAD_CAT_ID"]: r for r in supgp}
    out: list[dict] = []
    counts = {
        "gp": len(g),
        "supgp": len(s),
        "overlap": len(g.keys() & s.keys()),
        "gp_only": len(g.keys() - s.keys()),
        "supgp_only": len(s.keys() - g.keys()),
        "chose_supgp": 0,
        "chose_gp": 0,
    }
    for nid in sorted(g.keys() | s.keys()):
        if nid in g and nid in s:
            if _epoch(s[nid]) >= _epoch(g[nid]):
                rec, src = dict(s[nid]), "supgp"
                counts["chose_supgp"] += 1
            else:
                rec, src = dict(g[nid]), "gp"
                counts["chose_gp"] += 1
        elif nid in s:
            rec, src = dict(s[nid]), "supgp-only"
        else:
            rec, src = dict(g[nid]), "gp-only"
        rec["_source"] = src
        rec["_rms_km"] = float(rec["RMS"]) if rec.get("RMS") not in (None, "") else None
        out.append(rec)
    counts["merged"] = len(out)
    return out, counts
