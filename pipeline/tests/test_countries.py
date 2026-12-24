"""Whole-country cell sets: border reading and selection, centre-containment fill with holes, the antimeridian cut, the
small-island rule, population conservation across tile seams and the dateline, and the output schema, all on synthetic
fixtures (no network). Expected values come from h3's own polyfill, hand geometry or numpy sums over the synthetic
grid, never from running the pipeline. The last tests check the real builds when they exist."""

import json
import math
import zipfile
from pathlib import Path

import h3
import numpy as np
import pytest
import shapefile

from starthread_pipeline import ghsl
from starthread_pipeline.countries import (
    RESOLUTION,
    build,
    country_cells,
    country_population,
    ghsl_reader,
    lon_extent,
    read_borders,
    representative_point,
    select_country,
    split_antimeridian,
    write_index,
)

FIXTURE = Path(__file__).parent / "fixtures" / "countries" / "synthetic.json"
OUT = Path(__file__).resolve().parents[2] / "public" / "data" / "countries"


def box(lon0: float, lat0: float, lon1: float, lat1: float) -> list[tuple[float, float]]:
    """A closed counter-clockwise (lon, lat) ring; lon1 may be < lon0 to mean "eastwards across ±180°"."""
    return [(lon0, lat0), (lon1, lat0), (lon1, lat1), (lon0, lat1), (lon0, lat0)]


@pytest.fixture
def borders_zip(tmp_path: Path) -> Path:
    """The synthetic features written as a Natural Earth-shaped zip (shp/shx/dbf/VERSION.txt)."""
    feats = json.loads(FIXTURE.read_text())["features"]
    stem = tmp_path / "ne_test"
    w = shapefile.Writer(str(stem), shapeType=shapefile.POLYGON)
    for field in ("ISO_A3", "ADM0_A3", "ADMIN"):
        w.field(field, "C", size=60)
    for f in feats:
        w.poly(f["rings"])
        w.record(f["ISO_A3"], f["ADM0_A3"], f["ADMIN"])
    w.close()
    path = tmp_path / "ne_test.zip"
    with zipfile.ZipFile(path, "w") as z:
        for ext in ("shp", "shx", "dbf"):
            z.write(f"{stem}.{ext}", f"ne_test.{ext}")
        z.writestr("ne_test.VERSION.txt", "9.9.9\n")
    return path


# ---- borders and the fill ------------------------------------------------------------------------------------------


def test_square_with_a_hole_is_h3s_own_polyfill(borders_zip):
    version, feats = read_borders(borders_zip)
    assert version == "9.9.9"
    name, polys = select_country(feats, "sqr")
    assert name == "Square with a hole"  # ISO_A3 wins over the decoy whose ADM0_A3 is also SQR
    assert len(polys) == 1 and len(polys[0][1]) == 1
    cells, rescued = country_cells(polys)
    outer = [(-1.0, 36.0), (-1.0, 37.0), (0.0, 37.0), (0.0, 36.0)]
    hole = [(-0.7, 36.3), (-0.7, 36.7), (-0.3, 36.7), (-0.3, 36.3)]
    assert cells == set(h3.polygon_to_cells(h3.LatLngPoly(outer, hole), RESOLUTION))
    assert rescued == 0
    # the hole removed cells: every cell centre is in the square and none in the hole
    full = set(h3.polygon_to_cells(h3.LatLngPoly(outer), RESOLUTION))
    in_hole = {c for c in full if -0.7 < h3.cell_to_latlng(c)[0] < -0.3 and 36.3 < h3.cell_to_latlng(c)[1] < 36.7}
    assert len(in_hole) >= 5  # a 0.4° square is about 7.8 res-5 cells
    assert cells == full - in_hole
    for c in cells:
        lat, lon = h3.cell_to_latlng(c)
        assert -1.0 <= lat <= 0.0 and 36.0 <= lon <= 37.0
        assert not (-0.7 < lat < -0.3 and 36.3 < lon < 36.7)


def test_select_falls_back_to_adm0_a3_when_iso_a3_is_minus_99(borders_zip):
    _, feats = read_borders(borders_zip)
    name, polys = select_country(feats, "TNY")
    assert name == "Tiny island" and len(polys) == 1
    with pytest.raises(KeyError):
        select_country(feats, "ZZZ")


def test_island_smaller_than_a_cell_gives_the_one_cell_holding_it(borders_zip):
    _, feats = read_borders(borders_zip)
    _, polys = select_country(feats, "TNY")
    cells, rescued = country_cells(polys)
    # the 0.01° square is symmetric about (2.5, 40.5), so that is its representative point
    assert cells == {h3.latlng_to_cell(2.5, 40.5, RESOLUTION)}
    assert rescued == 1


def test_representative_point_of_a_c_shape_lies_in_an_arm_not_the_gap():
    # a "C" opening east: the bbox centre (0.5, 0.5) is in the gap; the middle latitude crosses only the spine
    ring = [(0, 0), (1, 0), (1, 0.2), (0.2, 0.2), (0.2, 0.8), (1, 0.8), (1, 1), (0, 1), (0, 0)]
    lat, lon = representative_point(([(float(x), float(y)) for x, y in ring], []))
    assert 0 < lon < 0.2 and 0.2 < lat < 0.8


# ---- antimeridian --------------------------------------------------------------------------------------------------


def test_polygon_across_the_antimeridian_covers_two_degrees_not_the_planet():
    across = (box(179.0, 10.0, -179.0, 12.0), [])
    pieces = split_antimeridian(across)
    assert len(pieces) == 2
    for outer, _ in pieces:
        xs = [x for x, _ in outer]
        assert max(xs) - min(xs) <= 1.0 + 1e-9
    cells, _ = country_cells([across])
    lons = [h3.cell_to_latlng(c)[1] for c in cells]
    assert all(abs(lon) > 178.8 for lon in lons)
    assert any(lon > 0 for lon in lons) and any(lon < 0 for lon in lons)
    # the same 2° x 2° box at the prime meridian: same latitude band and width, so a near-equal count
    ref, _ = country_cells([(box(-1.0, 10.0, 1.0, 12.0), [])])
    assert abs(len(cells) - len(ref)) / len(ref) < 0.05


def test_polygons_that_do_not_cross_are_left_alone():
    poly = (box(170.0, 50.0, 180.0, 52.0), [])  # touches +180 but never wraps
    assert split_antimeridian(poly) == [poly]


def test_lon_extent_wraps_across_the_antimeridian():
    assert lon_extent([10.0, 20.0, 15.0]) == (10.0, 20.0)
    assert lon_extent([179.0, -179.0, 178.5]) == (178.5, -179.0)  # west > east: crosses ±180°


# ---- population ----------------------------------------------------------------------------------------------------

DX = 1.0 / 120.0  # GHSL 30 arc-second pixel


class FakeGhsl:
    """GHSL tiles from a sparse global pixel grid, served through the real ghsl_reader/_tile_window path by replacing
    only the download and the TIFF decode."""

    def __init__(self, pixels: dict[tuple[int, int], float]):
        self.tiles: dict[tuple[int, int], np.ndarray] = {}
        for (gr, gc), v in pixels.items():
            key = (gr // 1200 + 1, gc // 1200 + 1)
            if key not in self.tiles:
                self.tiles[key] = np.zeros((1200, 1200))
            self.tiles[key][gr % 1200, gc % 1200] = v

    def fetch_tile(self, row: int, col: int, cache_dir: Path) -> dict | None:
        if (row, col) not in self.tiles:
            return None  # open ocean
        lon0 = ghsl.GRID_LON0 + (col - 1) * ghsl.TILE_DEG
        lat0 = ghsl.GRID_LAT0 - (row - 1) * ghsl.TILE_DEG
        return {"values": self.tiles[(row, col)], "transform": (lon0, lat0, DX, DX)}

    @staticmethod
    def read_window(doc: dict, r0: int, r1: int, c0: int, c1: int) -> np.ndarray:
        return doc["values"][max(r0, 0) : min(r1, 1200), max(c0, 0) : min(c1, 1200)]


def pixel(lat: float, lon: float) -> tuple[int, int]:
    """Global (row, col) of the GHSL pixel holding a point, longitude taken on the grid's own [-180.008, 179.992)."""
    lon = (lon - ghsl.GRID_LON0) % 360.0 + ghsl.GRID_LON0
    return math.floor((ghsl.GRID_LAT0 - lat) / DX), math.floor((lon - ghsl.GRID_LON0) / DX)


def block(lat0: float, lat1: float, lon0: float, lon1: float, seed: int) -> dict[tuple[int, int], float]:
    """Pixels whose centres lie in the box (lon1 < lon0 means across ±180°), each holding 1-9 people."""
    rng = np.random.default_rng(seed)
    out = {}
    width = (lon1 - lon0) % 360.0
    r_top, _ = pixel(lat1, lon0)
    r_bot, _ = pixel(lat0, lon0)
    for r in range(r_top, r_bot + 1):
        lat = ghsl.GRID_LAT0 - (r + 0.5) * DX
        if not lat0 <= lat <= lat1:
            continue
        lons = ghsl.GRID_LON0 + (np.arange(43200) + 0.5) * DX
        for gc in np.nonzero((lons - lon0) % 360.0 <= width)[0].tolist():
            out[(r, gc)] = float(rng.integers(1, 10))
    return out


def test_population_is_conserved_across_a_tile_seam(monkeypatch):
    # people around lon 30°, straddling the GHSL column seam at 29.9921°, all deep inside the country's cells
    people = block(-0.2, 0.2, 29.8, 30.2, seed=1)
    assert {gc // 1200 for _, gc in people} == {20, 21}
    stray = {pixel(0.0, 31.6): 1000.0}  # outside every cell: must be dropped, not misassigned
    fake = FakeGhsl({**people, **stray})
    monkeypatch.setattr(ghsl, "fetch_tile", fake.fetch_tile)
    monkeypatch.setattr(ghsl, "read_window", fake.read_window)
    cells, _ = country_cells([(box(29.5, -0.5, 30.5, 0.5), [])])
    pop, used, _ = country_population(cells, ghsl_reader(Path("unused")))
    assert sum(pop.values()) == pytest.approx(sum(people.values()))
    assert set(pop) == cells
    assert set(used) == {"R9_C21", "R9_C22"}


def test_population_is_conserved_across_the_antimeridian(monkeypatch):
    # people at 179.8°E-179.8°W, including the 0.008° sliver GHSL stores at the west edge of column 1
    people = block(10.8, 11.2, 179.8, -179.8, seed=2)
    assert {gc // 1200 for _, gc in people} == {0, 35}
    fake = FakeGhsl(people)
    monkeypatch.setattr(ghsl, "fetch_tile", fake.fetch_tile)
    monkeypatch.setattr(ghsl, "read_window", fake.read_window)
    cells, _ = country_cells([(box(179.0, 10.0, -179.0, 12.0), [])])
    pop, _, _ = country_population(cells, ghsl_reader(Path("unused")))
    assert sum(pop.values()) == pytest.approx(sum(people.values()))


def test_a_cell_east_of_the_last_ghsl_column_reads_the_sliver_stored_in_column_1(monkeypatch):
    # GHSL's grid starts at -180.008°, so 179.992°-180° is stored at the west edge of column 1; this cell lies wholly
    # east of 179.88° (it does not cross ±180°) yet reaches 179.999°, so one of its pixels lives in column 1
    cell = "85bb224bfffffff"
    assert h3.latlng_to_cell(-43.47, 179.995, RESOLUTION) == cell
    assert max(lon for _, lon in h3.cell_to_boundary(cell)) < 180.0
    where = pixel(-43.47, 179.995)
    assert where[1] == 0
    fake = FakeGhsl({where: 42.0})
    monkeypatch.setattr(ghsl, "fetch_tile", fake.fetch_tile)
    monkeypatch.setattr(ghsl, "read_window", fake.read_window)
    pop, _, _ = country_population({cell}, ghsl_reader(Path("unused")))
    assert pop == {cell: 42.0}


# ---- output --------------------------------------------------------------------------------------------------------


def test_document_columns_counts_and_index(tmp_path):
    cells, _ = country_cells([(box(36.0, -1.0, 37.0, 0.0), [])])
    population = {c: 10.4 for c in cells}
    doc = build("SQR", "Square", cells, population, centre=(-0.5, 36.5), borders_version="5.1.1", rescued_parts=0)
    cols = doc["cells"]
    assert set(cols) == {"h3", "lat", "lon", "population"}
    assert len({len(v) for v in cols.values()}) == 1 and len(cols["h3"]) == len(cells)
    assert doc["counts"]["cells"] == len(cells)
    assert doc["counts"]["population"] == sum(cols["population"]) == 10 * len(cells)
    assert cols["h3"] == sorted(cells)
    for c, la, lo in zip(cols["h3"], cols["lat"], cols["lon"], strict=True):
        assert (la, lo) == tuple(round(v, 4) for v in h3.cell_to_latlng(c))
    lat_min, lon_min, lat_max, lon_max = doc["bbox"]
    assert lat_min < -1.0 and lat_max > 0.0 and lon_min < 36.0 and lon_max > 37.0
    assert doc["resolution"] == RESOLUTION and doc["iso3"] == "SQR"
    assert "v5.1.1" in doc["sources"]["borders"] and "GHS-POP" in doc["sources"]["population"]

    (tmp_path / "SQR.json").write_text(json.dumps(doc))
    across, _ = country_cells([(box(179.0, 10.0, -179.0, 12.0), [])])
    other = build("AMX", "Across", across, {}, centre=(11.0, 180.0), borders_version=None)
    assert other["bbox"][1] > other["bbox"][3]  # crosses ±180°: lonMin > lonMax
    (tmp_path / "AMX.json").write_text(json.dumps(other))
    index = write_index(tmp_path)
    assert [e["name"] for e in index] == ["Across", "Square"]
    assert index[1] == {
        "iso3": "SQR",
        "name": "Square",
        "cells": len(cells),
        "population": 10 * len(cells),
        "lat": -0.5,
        "lon": 36.5,
        "bbox": doc["bbox"],
    }


# ---- the committed country builds -------------------------------------------------------------------------


def real(iso3: str) -> dict:
    path = OUT / f"{iso3}.json"
    return json.loads(path.read_text())


def test_usa_has_about_37k_cells_and_340m_people_including_alaska_and_hawaii():
    doc = real("USA")
    assert 35_000 <= doc["counts"]["cells"] <= 39_000  # Puchol's simulator: "almost 37k cells" at res 5
    assert abs(doc["counts"]["population"] - 340e6) / 340e6 < 0.10
    lats, lons = doc["cells"]["lat"], doc["cells"]["lon"]
    assert any(la > 65 for la in lats)  # Alaska
    assert any(18.5 < la < 22.5 and -161 < lo < -154 for la, lo in zip(lats, lons, strict=True))  # Hawaii
    assert len(doc["cells"]["h3"]) == len(set(doc["cells"]["h3"])) == doc["counts"]["cells"]


# Rwanda's border cells also hold Goma and Bukavu (DR Congo), whose cells have their centre inside Rwanda: the pixels
# inside Rwanda's own polygon sum to about 14.8 M, the cells to about 15.8 M, hence the wider upper bound.
@pytest.mark.parametrize(("iso3", "low", "high"), [("KEN", 50e6, 60e6), ("RWA", 13e6, 16.5e6)])
def test_country_population_is_plausible(iso3, low, high):
    assert low <= real(iso3)["counts"]["population"] <= high


# ---- surround ------------------------------------------------------------------------------------------------------


def _feature(code: str, ring: list[tuple[float, float]]) -> dict:
    return {"ISO_A3": code, "ADM0_A3": code, "ADMIN": code, "geometry": {"type": "Polygon", "coordinates": [ring]}}


def _gc_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    return h3.great_circle_distance(a, b, unit="km")


def test_surround_is_the_neighbours_land_within_the_radius_and_never_the_sea_or_the_country():
    from starthread_pipeline.countries import ring_spacing_km, surround_cells

    feats = [
        _feature("AAA", box(0.0, 0.0, 1.0, 1.0)),
        _feature("BBB", box(1.0, 0.0, 3.0, 1.0)),  # shares A's east edge, extends 220 km past it
        _feature("CCC", box(20.0, 0.0, 21.0, 1.0)),  # far away
    ]
    a_cells, _ = country_cells([(box(0.0, 0.0, 1.0, 1.0), [])])
    b_cells, _ = country_cells([(box(1.0, 0.0, 3.0, 1.0), [])])
    radius = 60.0
    owner = surround_cells(feats, "AAA", a_cells, radius_km=radius)
    assert owner and set(owner.values()) == {"BBB"}
    assert not set(owner) & a_cells
    assert set(owner) <= b_cells  # land of B only: no sea cell (north and south of the strip) and nothing of C
    a_centres = [h3.cell_to_latlng(c) for c in a_cells]
    near = lambda c: min(_gc_km(h3.cell_to_latlng(c), p) for p in a_centres)  # noqa: E731
    # inside the radius, give or take a ring's spacing (rings are counted on the grid, not in kilometres)
    assert max(near(c) for c in owner) <= radius + ring_spacing_km()
    missed = [c for c in b_cells - set(owner) if near(c) <= radius - ring_spacing_km()]
    assert missed == []
    assert any(near(c) > radius + ring_spacing_km() for c in b_cells - set(owner))  # B goes on beyond it


def test_ring_spacing_is_root_three_edges():
    from starthread_pipeline.countries import ring_spacing_km

    assert ring_spacing_km() == pytest.approx(math.sqrt(3) * h3.average_hexagon_edge_length(5, unit="km"))
    # neighbouring res-5 centres are that far apart on average, within the hexagons' distortion
    c = h3.latlng_to_cell(45.0, 5.0, 5)
    d = [_gc_km(h3.cell_to_latlng(c), h3.cell_to_latlng(n)) for n in h3.grid_ring(c, 1)]
    assert sum(d) / len(d) == pytest.approx(ring_spacing_km(), rel=0.15)


def test_the_surround_documents_hold_only_other_countries_when_built():
    for path in sorted(OUT.glob("*.surround.json")):
        doc = json.loads(path.read_text())
        own = set(json.loads((OUT / f"{doc['iso3']}.json").read_text())["cells"]["h3"])
        cells = doc["cells"]
        assert not own & set(cells["h3"]), path.name
        assert doc["iso3"] not in doc["countries"]
        n = len(cells["h3"])
        assert all(len(cells[k]) == n for k in ("lat", "lon", "population", "country"))
        assert doc["counts"] == {"cells": n, "population": sum(cells["population"])}
        assert doc["radiusKm"] == 1000.0
