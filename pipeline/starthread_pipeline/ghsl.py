"""GHSL GHS-POP tiles for the demand pipeline: fetch one 10°×10° population tile at a time and read a
window of it with numpy, so a region costs a few megabytes instead of the multi-gigabyte global file.

Product: GHS_POP_E2025_GLOBE_R2023A_4326_30ss_V1_0 (population count per 30 arc-second pixel, epoch 2025, WGS84),
published by the European Commission JRC under CC BY 4.0 and tiled as BigTIFF files (LZW, float64, 256×256 internal
tiles, NoData -200). Tiles that are entirely open ocean are not published (the server answers 404); the pipeline
records them as missing and counts them as zero people.

The reader below understands exactly what GHSL ships (classic or BigTIFF; strips or tiles; none, LZW or Deflate
compression; integer or IEEE samples; no predictor) and refuses anything else, which is cheaper and more honest than
pulling GDAL into the pipeline for one file family. The LZW decoder is pure Python and is only run on the internal
tiles that intersect the requested window.
"""

from __future__ import annotations

import math
import struct
import sys
import urllib.error
import urllib.request
import zipfile
import zlib
from pathlib import Path

import numpy as np

PRODUCT = "GHS_POP_E2025_GLOBE_R2023A_4326_30ss_V1_0"
RELEASE_URL = "https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GHSL/GHS_POP_GLOBE_R2023A/GHS_POP_E2025_GLOBE_R2023A_4326_30ss/V1-0/"
TILE_URL = RELEASE_URL + "tiles/" + PRODUCT + "_R{row}_C{col}.zip"
LICENCE = "CC BY 4.0"
CITATION = (
    "Schiavina M., Freire S., Carioli A., MacManus K. (2023): GHS-POP R2023A - GHS population grid multitemporal "
    "(1975-2030). European Commission, Joint Research Centre (JRC). doi:10.2905/2FF68A52-5B5B-4A22-8F40-C41DA8332CFE"
)
NODATA = -200.0
USER_AGENT = "starthread/0.1 (open-source Starlink explorer; demand build)"
# The published WGS84 tile grid: 10° tiles, 1200 px of 30", row 1 at the top. The origin is read from the tiles'
# ModelTiepoint tags and is not a round number; fetch_tile verifies every tile against it.
TILE_DEG = 10.0
GRID_LON0 = -180.0079164
GRID_LAT0 = 89.0995834
ROWS, COLS = 18, 36

Transform = tuple[float, float, float, float]  # (lon of left edge, lat of top edge, pixel width, pixel height)


def tile_index(lat: float, lon: float) -> tuple[int, int]:
    """1-based (row, col) of the tile holding a point."""
    row = math.floor((GRID_LAT0 - lat) / TILE_DEG) + 1
    col = math.floor((lon - GRID_LON0) / TILE_DEG) + 1
    return row, col


def tile_name(row: int, col: int) -> str:
    return f"R{row}_C{col}"


def tiles_for_bbox(lat_min: float, lat_max: float, lon_min: float, lon_max: float) -> list[tuple[int, int]]:
    r0, c0 = tile_index(lat_max, lon_min)
    r1, c1 = tile_index(lat_min, lon_max)
    if c0 < 1 or c1 > COLS or r0 < 1 or r1 > ROWS:
        raise ValueError("region leaves the GHSL tile grid (dateline or pole); not supported")
    return [(r, c) for r in range(r0, r1 + 1) for c in range(c0, c1 + 1)]


def fetch_tile(row: int, col: int, cache_dir: Path) -> dict | None:
    """The tile's parsed GeoTIFF (see parse_tiff), downloaded once into cache_dir; None when GHSL publishes no tile
    there (open ocean)."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    zip_path = cache_dir / f"{PRODUCT}_{tile_name(row, col)}.zip"
    missing = zip_path.with_suffix(".missing")
    if missing.exists():
        return None
    if not zip_path.exists():
        url = TILE_URL.format(row=row, col=col)
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=300) as res:
                zip_path.write_bytes(res.read())
        except urllib.error.HTTPError as ex:
            if ex.code == 404:
                missing.write_text(url)
                return None
            raise
        print(f"fetched {url}", file=sys.stderr)
    with zipfile.ZipFile(zip_path) as z:
        tif = next(n for n in z.namelist() if n.endswith(".tif"))
        doc = parse_tiff(z.read(tif))
    lon0, lat0 = doc["transform"][0], doc["transform"][1]
    want_lon = GRID_LON0 + (col - 1) * TILE_DEG
    want_lat = GRID_LAT0 - (row - 1) * TILE_DEG
    if abs(lon0 - want_lon) > 1e-3 or abs(lat0 - want_lat) > 1e-3:
        raise ValueError(
            f"tile {tile_name(row, col)} is georeferenced at {lon0},{lat0}, expected {want_lon},{want_lat}"
        )
    return doc


# ---- minimal GeoTIFF reader ---------------------------------------------------------------------------------------

_TYPE_SIZE = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8}
_TYPE_FMT = {1: "B", 3: "H", 4: "I", 6: "b", 7: "B", 8: "h", 9: "i", 11: "f", 12: "d", 16: "Q", 17: "q", 18: "Q"}


def _read_ifd(data: bytes, bo: str, bigtiff: bool) -> dict[int, tuple]:
    if bigtiff:
        off = struct.unpack(bo + "Q", data[8:16])[0]
        n = struct.unpack(bo + "Q", data[off : off + 8])[0]
        base, entry, head = off + 8, 20, "HHQ"
    else:
        off = struct.unpack(bo + "I", data[4:8])[0]
        n = struct.unpack(bo + "H", data[off : off + 2])[0]
        base, entry, head = off + 2, 12, "HHI"
    inline = 8 if bigtiff else 4
    tags: dict[int, tuple] = {}
    for i in range(n):
        e = data[base + entry * i : base + entry * (i + 1)]
        tag, typ, cnt = struct.unpack(bo + head, e[: entry - inline])
        size = _TYPE_SIZE[typ] * cnt
        if size <= inline:
            raw = e[entry - inline : entry - inline + size]
        else:
            valoff = struct.unpack(bo + ("Q" if bigtiff else "I"), e[entry - inline : entry])[0]
            raw = data[valoff : valoff + size]
        if typ == 2:
            tags[tag] = (raw.rstrip(b"\0").decode("latin-1"),)
        elif typ in _TYPE_FMT:
            tags[tag] = struct.unpack(bo + _TYPE_FMT[typ] * cnt, raw)
    return tags


def parse_tiff(data: bytes) -> dict:
    """Header, geotransform and segment layout of a single-band GeoTIFF; pixels are decoded later, per window."""
    bo = {b"II": "<", b"MM": ">"}[data[:2]]
    magic = struct.unpack(bo + "H", data[2:4])[0]
    tags = _read_ifd(data, bo, bigtiff=(magic == 43))
    if tags.get(277, (1,))[0] != 1:
        raise ValueError("only single-band rasters are supported")
    if tags.get(317, (1,))[0] != 1:
        raise ValueError("TIFF predictor is not supported")
    bits, fmt = tags[258][0], tags.get(339, (1,))[0]
    dtype = {(3, 32): "f4", (3, 64): "f8", (1, 8): "u1", (1, 16): "u2", (1, 32): "u4", (2, 16): "i2", (2, 32): "i4"}
    if (fmt, bits) not in dtype:
        raise ValueError(f"unsupported sample format {fmt}/{bits}")
    scale, tie = tags.get(33550), tags.get(33922)
    if not scale or not tie:
        raise ValueError("not a GeoTIFF (no ModelPixelScale/ModelTiepoint)")
    width, height = tags[256][0], tags[257][0]
    if 324 in tags:  # tiled
        layout = ("tiles", tags[322][0], tags[323][0], tags[324], tags[325])
    else:
        layout = ("strips", width, tags.get(278, (height,))[0], tags[273], tags[279])
    return {
        "data": data,
        "bo": bo,
        "width": width,
        "height": height,
        "dtype": np.dtype(bo + dtype[(fmt, bits)]),
        "compression": tags.get(259, (1,))[0],
        "layout": layout,
        "transform": (tie[3] - tie[0] * scale[0], tie[4] + tie[1] * scale[1], scale[0], scale[1]),
    }


def _decompress(raw: bytes, compression: int) -> bytes:
    if compression == 1:
        return raw
    if compression == 5:
        return lzw_decode(raw)
    if compression in (8, 32946):
        return zlib.decompress(raw)
    raise ValueError(f"unsupported TIFF compression {compression}")


def read_window(doc: dict, row0: int, row1: int, col0: int, col1: int) -> np.ndarray:
    """Pixels [row0:row1, col0:col1] (clipped to the raster), decoding only the segments that overlap."""
    row0, col0 = max(row0, 0), max(col0, 0)
    row1, col1 = min(row1, doc["height"]), min(col1, doc["width"])
    out = np.zeros((max(row1 - row0, 0), max(col1 - col0, 0)), dtype=doc["dtype"].newbyteorder("="))
    if out.size == 0:
        return out
    kind, seg_w, seg_h, offsets, counts = doc["layout"]
    across = -(-doc["width"] // seg_w)
    for j in range(row0 // seg_h, (row1 - 1) // seg_h + 1):
        for i in range(col0 // seg_w, (col1 - 1) // seg_w + 1):
            k = j * across + i
            raw = _decompress(doc["data"][offsets[k] : offsets[k] + counts[k]], doc["compression"])
            seg = np.frombuffer(raw, dtype=doc["dtype"])
            h = min(seg_h, doc["height"] - j * seg_h) if kind == "strips" else seg_h
            seg = seg[: h * seg_w].reshape(h, seg_w)
            r0, c0 = max(row0, j * seg_h), max(col0, i * seg_w)
            r1, c1 = min(row1, j * seg_h + h), min(col1, i * seg_w + seg_w)
            out[r0 - row0 : r1 - row0, c0 - col0 : c1 - col0] = seg[
                r0 - j * seg_h : r1 - j * seg_h, c0 - i * seg_w : c1 - i * seg_w
            ]
    return out


def lzw_decode(data: bytes) -> bytes:
    """TIFF 6.0 LZW (MSB-first codes, 9→12 bits, early change) in pure Python."""
    out = bytearray()
    buf = data + b"\0\0\0"
    nbits = len(data) * 8
    pos, width = 0, 9
    table: list[bytes] = []
    prev: bytes | None = None
    while pos + width <= nbits:
        byte = pos >> 3
        chunk = int.from_bytes(buf[byte : byte + 3], "big")
        code = (chunk >> (24 - (pos & 7) - width)) & ((1 << width) - 1)
        pos += width
        if code == 256:
            table = [bytes((i,)) for i in range(256)] + [b"", b""]
            width, prev = 9, None
            continue
        if code == 257:
            break
        if prev is None:
            entry = table[code]
        elif code < len(table):
            entry = table[code]
            table.append(prev + entry[:1])
        elif code == len(table):
            entry = prev + prev[:1]
            table.append(entry)
        else:
            raise ValueError("corrupt LZW stream")
        out += entry
        prev = entry
        if len(table) >= (1 << width) - 1 and width < 12:
            width += 1
    return bytes(out)
