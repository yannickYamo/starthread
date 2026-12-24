"""Demand per cell: disc coverage, population conservation, the background ring, the demand formula and
the GeoTIFF reader, all on synthetic fixtures (no network). Expected values are hand-derived or from Pillow/libtiff,
never from running the pipeline."""

import io
import json
import math

import h3
import numpy as np
import pytest
from PIL import Image, TiffImagePlugin

from starthread_pipeline import ghsl
from starthread_pipeline.demand import (
    RESOLUTION,
    aggregate_pixels,
    background_cells,
    build,
    cells_bbox,
    disc_cells,
)

NAIROBI = (-1.2921, 36.8219)


# ---- disc coverage -------------------------------------------------------------------------------------------------


def test_small_disc_is_only_the_centre_cell():
    assert disc_cells(*NAIROBI, 1.0) == {h3.latlng_to_cell(*NAIROBI, RESOLUTION)}


def test_disc_cells_are_exactly_the_cells_whose_centre_is_within_radius():
    r = 150.0
    cells = disc_cells(*NAIROBI, r)
    for c in cells:
        assert h3.great_circle_distance(h3.cell_to_latlng(c), NAIROBI, unit="km") <= r
    # completeness: nothing within the radius was missed (search a disk far wider than the radius)
    centre = h3.latlng_to_cell(*NAIROBI, RESOLUTION)
    for c in h3.grid_disk(centre, 40):
        if h3.great_circle_distance(h3.cell_to_latlng(c), NAIROBI, unit="km") <= r:
            assert c in cells
    # the covered area is the disc's area (pi * 150^2 = 70,686 km^2) within the jitter of one ring of cells
    area = sum(h3.cell_area(c, unit="km^2") for c in cells)
    assert abs(area - math.pi * r * r) / (math.pi * r * r) < 0.05


def test_disc_cells_are_contiguous_at_the_requested_resolution():
    cells = disc_cells(69.65, 18.96, 150.0)  # near a high latitude the grid is skewed; still one connected set
    assert all(h3.get_resolution(c) == RESOLUTION for c in cells)
    seen = {next(iter(cells))}
    frontier = list(seen)
    while frontier:
        c = frontier.pop()
        for n in h3.grid_ring(c, 1):
            if n in cells and n not in seen:
                seen.add(n)
                frontier.append(n)
    assert seen == cells


# ---- background ring -----------------------------------------------------------------------------------------------


def test_background_ring_around_one_hexagon_is_six_then_eighteen_cells():
    c = h3.latlng_to_cell(*NAIROBI, RESOLUTION)
    assert not h3.is_pentagon(c)
    assert background_cells({c}, 1) == set(h3.grid_ring(c, 1))
    assert len(background_cells({c}, 1)) == 6
    assert len(background_cells({c}, 2)) == 18


def test_background_ring_touches_the_region_and_is_disjoint_from_it():
    region = disc_cells(*NAIROBI, 100.0)
    ring = background_cells(region, 1)
    assert ring.isdisjoint(region)
    for c in ring:
        assert any(n in region for n in h3.grid_ring(c, 1))
    assert background_cells(region, 1) < background_cells(region, 2)


# ---- aggregation ---------------------------------------------------------------------------------------------------


def _grid(lat0: float, lon0: float, rows: int, cols: int, step: float):
    """Pixel-centre coordinates for a raster whose top-left corner is (lat0, lon0)."""
    lats = lat0 - (np.arange(rows) + 0.5) * step
    lons = lon0 + (np.arange(cols) + 0.5) * step
    return lats, lons


def test_population_is_conserved_when_every_touched_cell_is_wanted():
    rng = np.random.default_rng(7)
    rows, cols, step = 120, 160, 0.01
    values = np.where(rng.random((rows, cols)) < 0.6, rng.integers(0, 500, (rows, cols)), 0).astype(float)
    values[5, 5] = ghsl.NODATA  # the sea convention: must not count as -200 people
    lats, lons = _grid(-0.5, 36.2, rows, cols, step)
    wanted = {h3.latlng_to_cell(la, lo, RESOLUTION) for la in lats for lo in lons}
    out = aggregate_pixels(values, (36.2, -0.5, step, step), wanted)
    assert set(out) == wanted
    assert math.isclose(sum(out.values()), values[values > 0].sum(), rel_tol=0, abs_tol=1e-6)


def test_each_pixel_goes_to_the_cell_holding_its_centre():
    rows, cols, step = 30, 30, 0.01
    values = np.zeros((rows, cols))
    values[12, 7] = 7.0
    lats, lons = _grid(-1.0, 36.7, rows, cols, step)
    target = h3.latlng_to_cell(lats[12], lons[7], RESOLUTION)
    wanted = {h3.latlng_to_cell(la, lo, RESOLUTION) for la in lats for lo in lons}
    out = aggregate_pixels(values, (36.7, -1.0, step, step), wanted)
    assert out[target] == 7.0
    assert sum(out.values()) == 7.0


def test_pixels_outside_the_wanted_cells_are_dropped_not_misassigned():
    rows, cols, step = 200, 200, 0.01  # 2 degrees: several res-5 cells
    values = np.ones((rows, cols))
    lats, lons = _grid(-0.3, 36.0, rows, cols, step)
    touched = {h3.latlng_to_cell(la, lo, RESOLUTION) for la in lats for lo in lons}
    assert len(touched) > 20
    keep = set(sorted(touched)[:5])
    out = aggregate_pixels(values, (36.0, -0.3, step, step), keep)
    assert set(out) == keep
    expected = sum(1 for la in lats for lo in lons if h3.latlng_to_cell(la, lo, RESOLUTION) in keep)
    assert sum(out.values()) == expected < rows * cols


def test_cells_bbox_contains_every_cell_centre():
    cells = disc_cells(*NAIROBI, 50.0)
    lat_min, lat_max, lon_min, lon_max = cells_bbox(cells)
    for c in cells:
        lat, lon = h3.cell_to_latlng(c)
        assert lat_min < lat < lat_max and lon_min < lon < lon_max


# ---- the document and the demand formula ---------------------------------------------------------------------------


def test_build_applies_the_formula_and_lists_region_before_background():
    centre = h3.latlng_to_cell(*NAIROBI, RESOLUTION)
    region = {centre}
    ring = background_cells(region, 1)
    population = dict.fromkeys(ring, 10.0)
    population[centre] = 1000.4
    doc = build("t", region, population, where={"kind": "cells"})
    assert doc["demand"] == {
        "takeRate": 0.01,
        "mbpsPerTerminal": 5.0,
        "formula": "demandMbps = population * takeRate * mbpsPerTerminal",
        "note": doc["demand"]["note"],
    }
    assert [c["background"] for c in doc["cells"]] == [False] + [True] * 6
    first = doc["cells"][0]
    assert first["h3"] == centre and first["population"] == 1000 and first["demandMbps"] == 50.0
    assert first["lat"] == round(h3.cell_to_latlng(centre)[0], 5)
    assert abs(first["areaKm2"] - 253) < 30
    assert doc["counts"] == {
        "cells": 7,
        "regionCells": 1,
        "backgroundCells": 6,
        "population": 1060,
        "regionPopulation": 1000,
        "backgroundPopulation": 60,
        "demandMbps": 53.0,
        "regionDemandMbps": 50.0,
    }


def test_build_rescales_with_take_rate_and_rate_per_terminal():
    centre = h3.latlng_to_cell(*NAIROBI, RESOLUTION)
    doc = build("t", {centre}, {centre: 2000}, where={}, rings=0, take_rate=0.02, mbps_per_terminal=10)
    assert doc["counts"]["backgroundCells"] == 0
    assert doc["cells"][0]["demandMbps"] == 2000 * 0.02 * 10 == 400.0


# ---- the GeoTIFF reader on files written by libtiff through Pillow --------------------------------------------------


def _geotiff(
    a: np.ndarray, compression: str, lon0: float, lat0: float, step: float, strip_bytes: int | None = None
) -> bytes:
    info = TiffImagePlugin.ImageFileDirectory_v2()
    info[33550] = (step, step, 0.0)
    info.tagtype[33550] = 12
    info[33922] = (0.0, 0.0, 0.0, lon0, lat0, 0.0)
    info.tagtype[33922] = 12
    buf = io.BytesIO()
    old = TiffImagePlugin.STRIP_SIZE
    try:
        if strip_bytes:
            TiffImagePlugin.STRIP_SIZE = strip_bytes
        Image.fromarray(a, mode="F").save(buf, format="TIFF", compression=compression, tiffinfo=info)
    finally:
        TiffImagePlugin.STRIP_SIZE = old
    return buf.getvalue()


@pytest.mark.parametrize("compression", ["raw", "tiff_lzw", "tiff_adobe_deflate"])
def test_reader_decodes_pillow_written_rasters_and_windows(compression):
    rng = np.random.default_rng(3)
    a = (rng.random((70, 90)) * 50).astype(np.float32)
    a[3, 4] = ghsl.NODATA
    doc = ghsl.parse_tiff(_geotiff(a, compression, 36.0, -1.0, 0.01, strip_bytes=4000))
    assert doc["transform"] == (36.0, -1.0, 0.01, 0.01)
    assert doc["layout"][0] == "strips"
    if compression != "raw":  # libtiff honours STRIP_SIZE: several strips, so strip seams are exercised
        assert doc["layout"][2] < 70
    assert np.array_equal(ghsl.read_window(doc, 0, 70, 0, 90), a)
    assert np.array_equal(ghsl.read_window(doc, 10, 45, 5, 60), a[10:45, 5:60])
    assert np.array_equal(ghsl.read_window(doc, 60, 200, 80, 200), a[60:, 80:])  # clipped to the raster
    assert ghsl.read_window(doc, 70, 80, 0, 10).size == 0


def test_reader_refuses_what_it_does_not_understand():
    a = np.zeros((4, 4), dtype=np.float32)
    buf = io.BytesIO()
    Image.fromarray(a, mode="F").save(buf, format="TIFF")
    with pytest.raises(ValueError, match="GeoTIFF"):
        ghsl.parse_tiff(buf.getvalue())


def test_lzw_known_vector():
    # TIFF 6.0 specification, section 13: the stream for bytes 7 7 7 8 8 7 7 6 6 is Clear 7 258 8 8 258 6 6 EOI
    codes = [256, 7, 258, 8, 8, 258, 6, 6, 257]
    bits = "".join(format(c, "09b") for c in codes)
    bits += "0" * (-len(bits) % 8)
    data = int(bits, 2).to_bytes(len(bits) // 8, "big")
    assert ghsl.lzw_decode(data) == bytes([7, 7, 7, 8, 8, 7, 7, 6, 6])


# ---- the tile grid -------------------------------------------------------------------------------------------------


def test_tile_index_matches_the_published_tile_corners():
    # corners read from the ModelTiepoint tags of four downloaded tiles
    assert ghsl.tile_index(-1.2921, 36.8219) == (10, 22)  # tile top-left (29.9921, -0.9004)
    assert ghsl.tile_index(48.8566, 2.3522) == (5, 19)  # (-0.0079, 49.0996)
    assert ghsl.tile_index(-51.7, -59.0) == (15, 13)  # (-60.0079, -50.9004)
    assert ghsl.tile_index(69.65, 18.96) == (2, 20)  # (9.9921, 79.0996)
    assert ghsl.tiles_for_bbox(-53.2, -50.2, -61.4, -56.6) == [(14, 12), (14, 13), (15, 12), (15, 13)]
    with pytest.raises(ValueError):
        ghsl.tiles_for_bbox(-1, 1, 179, 181)


def test_index_lists_disc_regions_and_flags_wider_builds_without_listing_them(tmp_path):
    from starthread_pipeline.demand import write_index

    def doc(name, kind="disc"):
        where = {"kind": kind, "lat": 1.0, "lon": 2.0, "radiusKm": 150.0} if kind == "disc" else {"kind": "cells"}
        return json.dumps({"name": name, "region": where, "counts": {"cells": 7}})

    (tmp_path / "paris.json").write_text(doc("paris"))
    (tmp_path / "paris-r2.json").write_text(doc("paris-r2"))
    (tmp_path / "custom.json").write_text(doc("custom", kind="cells"))
    index = write_index(tmp_path)
    assert [e["name"] for e in index] == ["paris"]
    assert index[0]["wider"] is True
    assert index[0]["cells"] == 7
    assert json.loads((tmp_path / "index.json").read_text()) == index


def test_build_ships_each_cell_boundary_as_lat_lon_vertices():
    from starthread_pipeline.demand import build

    c = h3.latlng_to_cell(48.85, 2.35, 5)
    doc = build("t", {c}, {c: 100.0}, where={"kind": "cells"}, rings=0)
    b = doc["cells"][0]["boundary"]
    assert len(b) in (5, 6)  # pentagons exist
    assert all(-90 <= la <= 90 and -180 <= lo <= 180 for la, lo in b)
    assert abs(sum(la for la, _ in b) / len(b) - doc["cells"][0]["lat"]) < 0.05
