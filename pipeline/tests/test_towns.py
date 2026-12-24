import h3

from starthread_pipeline import towns


def test_encode_writes_each_area_its_populated_children_in_order():
    a, b = h3.latlng_to_cell(51.5, -0.1, 5), h3.latlng_to_cell(52.5, -1.9, 5)
    data = towns.encode([a, b], {a: {40: 99.0, 3: 9.0, 7: 0.0}})
    assert list(data) == [2, 3, towns.quantize(9.0), 40, towns.quantize(99.0), 0]
    assert towns.quantize(99.0) == 64


def test_the_committed_files_cover_every_area_of_their_country():
    import json

    d = towns.ROOT / "public" / "data" / "countries"
    for f in d.glob("*.towns.bin"):
        iso3 = f.name.split(".")[0]
        n = len(json.loads((d / f"{iso3}.json").read_text())["cells"]["h3"])
        data, k, areas = f.read_bytes(), 0, 0
        while k < len(data):
            m = data[k]
            assert all(p < 49 for p in data[k + 1 : k + 1 + 2 * m : 2])
            k += 1 + 2 * m
            areas += 1
        assert areas == n, iso3
