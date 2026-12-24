"""Fail-closed validation of a merged element set. Raises ValidationError on any failure."""

from __future__ import annotations

import re
from datetime import UTC, datetime


class ValidationError(Exception):
    pass


LEO_MEAN_MOTION = (11.0, 16.6)  # rev/day; Starlink sits ~14.9-16.4
NAME_RE = re.compile(r"^(STARLINK|KUIPER)-\d+")


def validate(records: list[dict], now: datetime | None = None, previous_count: int | None = None) -> dict:
    now = now or datetime.now(UTC)
    if not records:
        raise ValidationError("empty element set")
    ids = [r["NORAD_CAT_ID"] for r in records]
    if len(ids) != len(set(ids)):
        raise ValidationError("duplicate NORAD ids")
    if previous_count and abs(len(records) - previous_count) / previous_count > 0.05:
        raise ValidationError(f"count drift {len(records)} vs previous {previous_count}")
    bad_name = sum(1 for r in records if not NAME_RE.match(r["OBJECT_NAME"]))
    if bad_name / len(records) > 0.05:
        raise ValidationError(f"{bad_name} records fail the STARLINK-* name pattern")
    ages_h = []
    for r in records:
        ep = datetime.fromisoformat(r["EPOCH"]).replace(tzinfo=UTC)
        age = (now - ep).total_seconds() / 3600
        if age < -1:
            raise ValidationError(f"{r['NORAD_CAT_ID']} epoch in the future: {r['EPOCH']}")
        if age > 24 * 30:
            raise ValidationError(f"{r['NORAD_CAT_ID']} epoch older than 30 days: {r['EPOCH']}")
        ages_h.append(age)
        mm = r["MEAN_MOTION"]
        if not (LEO_MEAN_MOTION[0] <= mm <= LEO_MEAN_MOTION[1]):
            raise ValidationError(f"{r['NORAD_CAT_ID']} mean motion {mm} outside LEO band")
        if not (0 <= r["ECCENTRICITY"] < 0.1):
            raise ValidationError(f"{r['NORAD_CAT_ID']} eccentricity {r['ECCENTRICITY']}")
    ages_h.sort()
    return {
        "count": len(records),
        "epoch_age_h": {
            "min": round(ages_h[0], 2),
            "median": round(ages_h[len(ages_h) // 2], 2),
            "p95": round(ages_h[int(len(ages_h) * 0.95)], 2),
            "max": round(ages_h[-1], 2),
        },
    }
