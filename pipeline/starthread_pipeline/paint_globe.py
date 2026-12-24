"""Paint the Earth texture from Natural Earth vectors (public domain) and NASA Black Marble (public domain).

Output: two equirectangular textures in public/textures/
  earth_painted.webp  (W×H, default 4096×2048 then downsampled to 2048×1024 for shipping)
  night_lights.webp   (1024×512, thresholded, tinted to the palette's city glow)

The look is the "national park poster" rule from ART_DIRECTION.md §4.1: one ocean gradient
(deep→shelf), five flat land colours by latitude/elevation band, ice from the glaciated-areas layer,
lakes as flat ocean, a 1.5 px darker coastline, no borders, no cities, and a 2% paper grain.
Natural Earth needs no attribution; NASA asks to be acknowledged. Deterministic (seeded grain).
"""

from __future__ import annotations

import argparse
import io
import itertools
import zipfile
from pathlib import Path

import numpy as np
import shapefile  # pyshp
from PIL import Image, ImageDraw, ImageFilter

PALETTE = {
    "ocean_deep": (0x1D, 0x5A, 0x73),
    "ocean": (0x2E, 0x8C, 0x9E),
    "ice": (0xE9, 0xE5, 0xDA),
    "sand": (0xC9, 0xB4, 0x6B),
    "olive": (0x8A, 0xA0, 0x62),
    "forest": (0x5B, 0x7D, 0x4A),
    "rust": (0xB3, 0x7A, 0x4C),
    "tundra": (0x9D, 0xA9, 0x8D),
    "city_glow": (0xFF, 0xC8, 0x78),
}


def _read_zip_shapes(zpath: Path):
    with zipfile.ZipFile(zpath) as z:
        names = {Path(n).suffix.lower(): n for n in z.namelist() if Path(n).suffix.lower() in (".shp", ".dbf", ".shx")}
        r = shapefile.Reader(
            shp=io.BytesIO(z.read(names[".shp"])),
            dbf=io.BytesIO(z.read(names[".dbf"])),
            shx=io.BytesIO(z.read(names[".shx"])),
        )
        return r.shapes()


def _draw_shapes(draw: ImageDraw.ImageDraw, shapes, W: int, H: int, fill, outline=None, width=0):
    for shp in shapes:
        pts = shp.points
        parts = [*list(shp.parts), len(pts)]
        for a, b in itertools.pairwise(parts):
            ring = [((x + 180.0) / 360.0 * W, (90.0 - y) / 180.0 * H) for x, y in pts[a:b]]
            if len(ring) >= 3:
                draw.polygon(ring, fill=fill, outline=outline, width=width)


def _band_colour(a: float):
    if a >= 66:
        return PALETTE["tundra"]
    if a >= 50:
        return PALETTE["forest"]
    if a >= 35:
        return PALETTE["olive"]
    if a >= 18:
        return PALETTE["sand"]  # the desert belts
    return PALETTE["forest"]  # equatorial forest


def land_colour_field(W: int, H: int, rng: np.random.Generator) -> np.ndarray:
    """One flat colour per latitude band (the poster rule, not a climate model), with the band edges
    wobbled by a smooth low-frequency function of longitude (±5°) so no edge is ruler-straight."""
    lon = (np.arange(W) + 0.5) / W * 2 * np.pi
    phases = rng.uniform(0, 2 * np.pi, 4)
    wobble = 5.0 * (
        0.5 * np.sin(2 * lon + phases[0]) + 0.3 * np.sin(5 * lon + phases[1]) + 0.2 * np.sin(9 * lon + phases[2])
    )
    lat = 90.0 - (np.arange(H) + 0.5) / H * 180.0
    out = np.zeros((H, W, 3), dtype=np.uint8)
    for j in range(W):
        a = np.abs(lat + wobble[j])
        col = np.empty((H, 3), dtype=np.uint8)
        col[:] = PALETTE["forest"]
        col[a >= 18] = PALETTE["sand"]
        col[a >= 35] = PALETTE["olive"]
        col[a >= 50] = PALETTE["forest"]
        col[a >= 66] = PALETTE["tundra"]
        out[:, j] = col
    return out


def _mask(ne_dir: Path, layer: str, width: int, height: int) -> Image.Image:
    """Rasterise each Natural Earth layer on the same equirectangular grid."""
    mask = Image.new("L", (width, height), 0)
    _draw_shapes(ImageDraw.Draw(mask), _read_zip_shapes(ne_dir / f"ne_50m_{layer}.zip"), width, height, fill=255)
    return mask


def paint(
    ne_dir: Path, night_src: Path, out_dir: Path, W: int = 4096, H: int = 2048, ship_w: int = 2048, seed: int = 7
):
    rng = np.random.default_rng(seed)
    # ocean gradient: deep at the equator, shelf-teal toward the poles and a bright band along coasts
    lat = np.abs(90.0 - (np.arange(H) + 0.5) / H * 180.0)[:, None]
    t = np.clip(lat / 90.0, 0, 1) ** 0.8
    deep, shelf = np.array(PALETTE["ocean_deep"], float), np.array(PALETTE["ocean"], float)
    ocean = (deep * (1 - t) + shelf * t)[:, :, None].transpose(0, 2, 1)  # H×1×3
    img = np.repeat(ocean, W, axis=1).astype(np.uint8)
    base = Image.fromarray(img, "RGB")

    land = _mask(ne_dir, "land", W, H)
    lakes = _mask(ne_dir, "lakes", W, H)
    ice = _mask(ne_dir, "glaciated_areas", W, H)

    land_a = np.array(land) > 0
    lake_a = np.array(lakes) > 0
    ice_a = np.array(ice) > 0
    land_a &= ~lake_a
    # continental shelf: a lighter ocean band within ~6 px (≈0.5°) of land
    shelf_band = np.array(land.filter(ImageFilter.MaxFilter(13))) > 0
    arr = np.array(base)
    shelf_col = (shelf * 0.85 + np.array(PALETTE["ice"], float) * 0.15).astype(np.uint8)
    arr[shelf_band & ~land_a] = (arr[shelf_band & ~land_a] * 0.55 + shelf_col * 0.45).astype(np.uint8)
    # land flats by latitude
    land_rgb = land_colour_field(W, H, rng)
    arr[land_a] = land_rgb[land_a]
    arr[ice_a & land_a] = PALETTE["ice"]
    # coastline: 1.5 px darker edge (erode land by 1 px and darken the rim)
    inner = np.array(land.filter(ImageFilter.MinFilter(3))) > 0
    rim = land_a & ~inner
    arr[rim] = (arr[rim] * 0.72).astype(np.uint8)
    # paper grain, 2% luminance, tileable enough at this scale
    grain = rng.normal(0, 0.02 * 255, size=(H, W, 1))
    arr = np.clip(arr.astype(float) + grain, 0, 255).astype(np.uint8)
    out_dir.mkdir(parents=True, exist_ok=True)
    painted = Image.fromarray(arr, "RGB").resize((ship_w, ship_w // 2), Image.LANCZOS)
    painted.save(out_dir / "earth_painted.webp", quality=88, method=6)

    # night lights: NASA Black Marble, thresholded, blurred, tinted; only where it is land
    night = Image.open(night_src).convert("L").resize((1024, 512), Image.LANCZOS)
    n = np.array(night).astype(float) / 255.0
    n = np.clip((n - 0.22) / 0.55, 0, 1) ** 0.9
    land_small = np.array(land.resize((1024, 512), Image.NEAREST)) > 0
    n[~land_small] = 0.0
    n = (
        np.array(Image.fromarray((n * 255).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(1.2))).astype(float)
        / 255.0
    )
    glow = np.array(PALETTE["city_glow"], float)
    nl = (n[:, :, None] * glow[None, None, :]).astype(np.uint8)
    Image.fromarray(nl, "RGB").save(out_dir / "night_lights.webp", quality=85, method=6)
    return {
        "earth": str(out_dir / "earth_painted.webp"),
        "night": str(out_dir / "night_lights.webp"),
        "land_fraction": float(land_a.mean()),
        "ice_fraction": float((ice_a & land_a).mean()),
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--ne", type=Path, default=Path("../raw/naturalearth"))
    ap.add_argument("--night", type=Path, default=Path("../raw/nasa/BlackMarble_2016_3km.jpg"))
    ap.add_argument("--out", type=Path, default=Path("../public/textures"))
    a = ap.parse_args(argv)
    print(paint(a.ne, a.night, a.out))


if __name__ == "__main__":
    main()
