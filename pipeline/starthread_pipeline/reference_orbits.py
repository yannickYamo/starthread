"""Generate the frozen orbital reference fixture used by the JS tests.

For a handful of satellites and instants, compute with python-sgp4 (WGS72, the same model
satellite.js uses): ECI position/velocity, GMST, ECEF position, ECEF velocity with the
Earth-rotation term removed (v_ecef = R·v_eci − ω × r_ecef), and look angles from five
observers at different latitudes. The JS side must agree within 1 km / 0.1°.
"""

from __future__ import annotations

import json
import math
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
from sgp4 import omm
from sgp4.api import Satrec, jday

OMEGA = 7.292115e-5  # rad/s, Earth rotation (IERS)
A_E, F = 6378.137, 1 / 298.257223563
E2 = F * (2 - F)
OBSERVERS = [
    ("equator", 0.0, 36.8),
    ("mid", 45.0, 7.0),
    ("high", 62.0, 15.0),
    ("south", -33.9, 151.2),
    ("tropic", 23.0, -82.0),
]


def gmst_rad(jd_ut1: float) -> float:
    # IAU-82 GMST as used by sgp4/satellite.js (Vallado gstime)
    tut1 = (jd_ut1 - 2451545.0) / 36525.0
    temp = -6.2e-6 * tut1**3 + 0.093104 * tut1**2 + (876600.0 * 3600 + 8640184.812866) * tut1 + 67310.54841
    temp = math.radians(temp / 240.0) % (2 * math.pi)
    return temp + 2 * math.pi if temp < 0 else temp


def eci_to_ecef(r, v, theta):
    c, s = math.cos(theta), math.sin(theta)
    R = np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]])
    r_e = R @ r
    v_e = R @ v - np.cross([0, 0, OMEGA], r_e)
    return r_e, v_e


def observer_ecef(lat_deg, lon_deg, h_km=0.0):
    lat, lon = math.radians(lat_deg), math.radians(lon_deg)
    N = A_E / math.sqrt(1 - E2 * math.sin(lat) ** 2)
    return np.array(
        [
            (N + h_km) * math.cos(lat) * math.cos(lon),
            (N + h_km) * math.cos(lat) * math.sin(lon),
            (N * (1 - E2) + h_km) * math.sin(lat),
        ]
    )


def look_angles(lat_deg, lon_deg, r_sat_ecef):
    lat, lon = math.radians(lat_deg), math.radians(lon_deg)
    d = r_sat_ecef - observer_ecef(lat_deg, lon_deg)
    south = math.sin(lat) * math.cos(lon) * d[0] + math.sin(lat) * math.sin(lon) * d[1] - math.cos(lat) * d[2]
    east = -math.sin(lon) * d[0] + math.cos(lon) * d[1]
    up = math.cos(lat) * math.cos(lon) * d[0] + math.cos(lat) * math.sin(lon) * d[1] + math.sin(lat) * d[2]
    rng = math.sqrt(south**2 + east**2 + up**2)
    el = math.degrees(math.asin(up / rng))
    az = math.degrees(math.atan2(-east, south) + math.pi) % 360
    return az, el, rng


def main(src: Path, out: Path, n_sats: int = 6):
    rows = json.loads(src.read_text())
    picks = [rows[i] for i in np.linspace(0, len(rows) - 1, n_sats, dtype=int)]
    fixture = {"model": "WGS72", "omega": OMEGA, "sats": [], "observers": OBSERVERS}
    for r in picks:
        f = dict(r)
        if int(f["NORAD_CAT_ID"]) > 339999:
            f["NORAD_CAT_ID"] = 1  # python-sgp4 satnum limit; metadata only
        s = Satrec()
        omm.initialize(s, f)
        ep = datetime.fromisoformat(r["EPOCH"]).replace(tzinfo=UTC)
        entry = {"omm": r, "samples": []}
        for dt_min in (0.0, 37.5, 180.0, 1440.0):
            t = ep + timedelta(minutes=dt_min)
            jd, fr = jday(t.year, t.month, t.day, t.hour, t.minute, t.second + t.microsecond / 1e6)
            e, p, v = s.sgp4(jd, fr)
            if e:
                raise ValueError(f"SGP4 returned error {e} at {t.isoformat()}")
            theta = gmst_rad(jd + fr)
            r_e, v_e = eci_to_ecef(np.array(p), np.array(v), theta)
            entry["samples"].append(
                {
                    "iso": t.isoformat().replace("+00:00", "Z"),
                    "minutes": dt_min,
                    "jd": jd + fr,
                    "gmst": theta,
                    "eci_r": list(p),
                    "eci_v": list(v),
                    "ecef_r": r_e.tolist(),
                    "ecef_v": v_e.tolist(),
                    "look": {name: look_angles(la, lo, r_e) for name, la, lo in OBSERVERS},
                }
            )
        fixture["sats"].append(entry)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(fixture, indent=1))
    print(f"wrote {out} with {len(fixture['sats'])} satellites", file=sys.stderr)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
