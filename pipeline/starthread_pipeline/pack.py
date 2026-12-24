"""Pack merged elements into fleet.bin (struct-of-arrays, little-endian) + meta.json.

Layout (all little-endian):
  header: magic 'STHR' (4 B), version u16, count u32, buildMs f64, refJd f64   = 26 B
  arrays, each `count` long, in this order:
    noradId   u32
    epochMin  f32          element epoch as minutes after refJd (refJd = floor of the earliest epoch; f32 keeps ~8 ms precision over 30 days)
    no_kozai  f32          mean motion, rad/min
    ecco      f32
    inclo     f32          rad
    nodeo     f32          rad
    argpo     f32          rad
    mo        f32          rad
    bstar     f32
    source    u8           0 gp, 1 supgp, 2 supgp-only, 3 gp-only
    rmsCm     u16          SupGP fit RMS in centimetres (0 = unknown)
    status    u8           0 unknown (catalogue status is a later artifact)
  names:   u32 per satellite = the number after the name prefix ('STARLINK-' or 'KUIPER-'; 0 if unparsable); the prefix is in meta.json
The JS reader rebuilds an OMM-like object per record for satellite.js json2satrec, or
initialises sgp4 directly from these radians-per-minute elements.
"""

from __future__ import annotations

import json
import math
import struct
import time
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from .merge import SOURCE_CODES

MAGIC = b"STHR"
VERSION = 2
DEG = math.pi / 180.0
XPDOTP = 1440.0 / (2.0 * math.pi)  # rev/day -> rad/min divisor, as in sgp4 twoline2rv


def _jd(iso: str) -> float:
    d = datetime.fromisoformat(iso).replace(tzinfo=UTC)
    y, m = d.year, d.month
    day = d.day + (d.hour + (d.minute + (d.second + d.microsecond / 1e6) / 60) / 60) / 24
    if m <= 2:
        y -= 1
        m += 12
    a = y // 100
    b = 2 - a + a // 4
    return int(365.25 * (y + 4716)) + int(30.6001 * (m + 1)) + day + b - 1524.5


def pack(records: list[dict], out_dir: Path, counts: dict, validation: dict, source_meta: dict) -> dict:
    n = len(records)
    norad = np.array([r["NORAD_CAT_ID"] for r in records], dtype="<u4")
    names = np.array(
        [int(r["OBJECT_NAME"].split("-")[1]) if r["OBJECT_NAME"].split("-")[-1].isdigit() else 0 for r in records],
        dtype="<u4",
    )
    jds = np.array([_jd(r["EPOCH"]) for r in records], dtype="<f8")
    ref_jd = float(np.floor(jds.min()))
    epoch = ((jds - ref_jd) * 1440.0).astype("<f4")

    def f32(key, scale=1.0):
        return np.array([r[key] * scale for r in records], dtype="<f4")

    no_kozai = np.array([r["MEAN_MOTION"] / XPDOTP for r in records], dtype="<f4")
    source = np.array([SOURCE_CODES[r["_source"]] for r in records], dtype="u1")
    rms = np.array([round(r["_rms_km"] * 100) if r.get("_rms_km") else 0 for r in records], dtype="<u2")
    status = np.zeros(n, dtype="u1")
    build_ms = time.time() * 1000
    blob = b"".join(
        [
            MAGIC,
            struct.pack("<HIdd", VERSION, n, build_ms, ref_jd),
            norad.tobytes(),
            epoch.tobytes(),
            no_kozai.tobytes(),
            f32("ECCENTRICITY").tobytes(),
            f32("INCLINATION", DEG).tobytes(),
            f32("RA_OF_ASC_NODE", DEG).tobytes(),
            f32("ARG_OF_PERICENTER", DEG).tobytes(),
            f32("MEAN_ANOMALY", DEG).tobytes(),
            f32("BSTAR").tobytes(),
            source.tobytes(),
            rms.tobytes(),
            status.tobytes(),
            names.tobytes(),
        ]
    )
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "fleet.bin").write_bytes(blob)
    # shell bins from mean motion (quick census; true geodetic altitude is computed client-side)
    meta = {
        "version": VERSION,
        "namePrefix": (records[0]["OBJECT_NAME"].split("-")[0] if records else "STARLINK"),
        "count": n,
        "buildMs": build_ms,
        "refJd": ref_jd,
        "epochAgeH": validation["epoch_age_h"],
        "merge": counts,
        "sources": source_meta,
        "bytes": len(blob),
        "flags": {"geocoderEnabled": True, "soundEnabled": True, "engineEnabled": True},
        "attribution": "Elements from CelesTrak (GP and SupGP; SupGP fitted from SpaceX public ephemerides). Not affiliated with SpaceX.",
    }
    (out_dir / "meta.json").write_text(json.dumps(meta, indent=1))
    return meta


def unpack(path: Path) -> list[dict]:
    """Reference decoder used by the round-trip test."""
    b = path.read_bytes()
    if len(b) < 26 or b[:4] != MAGIC:
        raise ValueError("Invalid fleet header")
    version, n, _build_ms, ref_jd = struct.unpack_from("<HIdd", b, 4)
    if version != VERSION:
        raise ValueError(f"Unsupported fleet version {version}")
    off = 26

    def take(dtype, count=n):
        nonlocal off
        arr = np.frombuffer(b, dtype=dtype, count=count, offset=off)
        off += arr.nbytes
        return arr

    norad = take("<u4")
    epoch_min = take("<f4")
    epoch = ref_jd + epoch_min.astype("<f8") / 1440.0
    no = take("<f4")
    ecc = take("<f4")
    inc = take("<f4")
    raan = take("<f4")
    argp = take("<f4")
    mo = take("<f4")
    bstar = take("<f4")
    source = take("u1")
    rms = take("<u2")
    status = take("u1")
    names = take("<u4")
    inv = {v: k for k, v in SOURCE_CODES.items()}
    return [
        dict(
            NORAD_CAT_ID=int(norad[i]),
            name=int(names[i]),
            epochJd=float(epoch[i]),
            no_kozai=float(no[i]),
            ecco=float(ecc[i]),
            inclo=float(inc[i]),
            nodeo=float(raan[i]),
            argpo=float(argp[i]),
            mo=float(mo[i]),
            bstar=float(bstar[i]),
            source=inv[int(source[i])],
            rms_km=int(rms[i]) / 100 or None,
            status=int(status[i]),
        )
        for i in range(n)
    ]
