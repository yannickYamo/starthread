import csv
import json

from starthread_pipeline import ground_regulators as gr


def test_merge_joins_sites_within_a_kilometre_and_adds_their_records():
    a = gr.node("ACMA", "AU", "A", -33.7848, 151.1309, 2, ["Ka"], None, 0.01, "1")
    b = gr.node("ACMA", "AU", "B", -33.7854, 151.1318, 3, ["E"], None, 0.01, "2")  # about 100 m away
    c = gr.node("ACMA", "AU", "C", -34.0, 151.0, 1, ["Ka"], None, 0.01, "3")
    out = gr.merge([a, b, c])
    assert [s["name"] for s in out] == ["A", "C"]
    assert out[0]["records"] == 5 and out[0]["bands"] == ["E", "Ka"]


def test_bands_by_frequency():
    assert gr.bands_of([2.2, 11.7, 18.175, 28.5, 73.5]) == ["E", "Ka", "Ku"]


def test_ised_reads_spacex_rows_and_the_stated_antenna_count(tmp_path):
    row = [""] * 60
    row[1], row[2], row[gr.ISED_LOCATION], row[gr.ISED_NAME] = (
        "28300",
        "1",
        "Calgary AB - 40 antennas",
        "Janet, AB (Starlink Gateway)",
    )
    row[gr.ISED_PROV], row[gr.ISED_LAT], row[gr.ISED_LON], row[gr.ISED_LICENSEE] = (
        "AB",
        "50.9988",
        "-113.9067",
        "SpaceX Canada Corp.",
    )
    other = list(row)
    other[gr.ISED_LICENSEE] = "Someone Else"
    p = tmp_path / "t.csv"
    with p.open("w", newline="") as f:
        csv.writer(f).writerows([row, other])
    (s,) = gr.ised(p)
    assert s["name"] == "Janet, AB" and s["dishes"] == 40 and s["bands"] == ["Ka"]


def test_a_regulator_site_supersedes_a_mapped_site_within_three_kilometres():
    osm = [{"id": "osm-1", "lat": -30.44, "lon": 149.68}, {"id": "osm-2", "lat": -31.0, "lon": 149.68}]
    (n,) = gr.to_nodes([gr.node("ACMA", "AU", "X", -30.4398, 149.6838, 1, ["Ka"], None, 0.01, "r")], osm)
    assert n["supersedes"] == ["osm-1"] and n["status"] == "licensed" and n["operator"] == "SpaceX"


def test_the_committed_file_has_every_site_with_a_licence_and_no_community_source():
    doc = json.loads((gr.Path(__file__).resolve().parents[2] / "public/data/ground-regulators.json").read_text())
    assert doc["counts"]["nodes"] == len(doc["nodes"]) >= 100
    for n in doc["nodes"]:
        assert n["source"] in {"ANATEL", "ACMA", "ISED", "Ofcom", "regulator document"}
        assert n["licence"] and -90 <= n["lat"] <= 90 and n["kind"] == "gateway"
