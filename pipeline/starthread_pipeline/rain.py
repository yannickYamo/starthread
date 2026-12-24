"""Rain fade on the Ku user downlink, worldwide (ADR-017): ITU-R P.618 slant-path rain attenuation at 11.7 GHz,
circular polarisation, on a 1° grid, for two exceedance levels (0.1 % and 0.01 % of an average year) and four
elevations. The browser interpolates in elevation and reads the cell's attenuation; it never runs P.618 itself.

Computed with `itur` (ITU-Rpy, MIT licence), which bundles the ITU-R P.837 rainfall-rate and P.839 rain-height maps.
`itur` is not a pipeline dependency (it pulls astropy, scipy and pyproj); run this module from an environment that has
it:  uv run --with itur python -m starthread_pipeline.rain

Output: `public/data/rain-ku.bin` (uint8, 0.25 dB per step, layers in the order p × elevation, rows from south to north,
columns from west to east) and `public/data/rain-ku.json` (the grid and its provenance)."""

from __future__ import annotations

import json
import warnings
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

FREQ_GHZ = 11.7
LAT0, LAT1 = -70, 80  # the fleet's service latitudes, with margin
STEP = 1.0
P_PERCENT = (0.1, 0.01)
ELEVATIONS = (25, 40, 60, 90)
DB_PER_STEP = 0.25


def grid() -> tuple[np.ndarray, np.ndarray]:
    lat = np.arange(LAT0, LAT1, STEP) + STEP / 2
    lon = np.arange(-180, 180, STEP) + STEP / 2
    return lat, lon


def quantize(db: np.ndarray) -> np.ndarray:
    """dB to uint8 steps of 0.25 dB, NaN (no rain data) as 0, capped at 63.75 dB."""
    q = np.rint(np.nan_to_num(db, nan=0.0) / DB_PER_STEP)
    return np.clip(q, 0, 255).astype(np.uint8)


def build(out_dir: Path) -> dict:
    warnings.filterwarnings("ignore")
    import itur  # optional and heavy, so imported here

    lat, lon = grid()
    la, lo = np.meshgrid(lat, lon, indexing="ij")
    layers = []
    for p in P_PERCENT:
        for el in ELEVATIONS:
            a = itur.rain_attenuation(la.ravel(), lo.ravel(), FREQ_GHZ, el, p=p, tau=45)
            layers.append(quantize(np.asarray(a.value).reshape(la.shape)))
    data = np.stack(layers)
    (out_dir / "rain-ku.bin").write_bytes(data.tobytes())
    meta = {
        "version": 1,
        "builtAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "source": "ITU-R P.618-13 rain attenuation (P.837 rainfall rate, P.838 coefficients, P.839 rain height), "
        f"computed with itur {itur.__version__} (MIT)",
        "freqGHz": FREQ_GHZ,
        "polarisationTiltDeg": 45,
        "lat0": LAT0,
        "lon0": -180,
        "stepDeg": STEP,
        "rows": len(lat),
        "cols": len(lon),
        "pPercent": list(P_PERCENT),
        "elevationsDeg": list(ELEVATIONS),
        "dbPerStep": DB_PER_STEP,
        "layout": "uint8 [p][elevation][row south→north][col west→east], cell centres at lat0 + (row + 0.5) step",
    }
    (out_dir / "rain-ku.json").write_text(json.dumps(meta, indent=2) + "\n")
    return meta


if __name__ == "__main__":
    print(build(Path(__file__).resolve().parents[2] / "public" / "data"))
