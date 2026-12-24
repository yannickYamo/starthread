"""ground_fcc: FCC IBFS earth-station filings -> ground nodes. Expected values are hand-computed from the synthetic
fixture in fixtures/ibfs (same pipe/'|^|' format as the bulk tables), never pasted from the code's output."""

from pathlib import Path

import pytest

from starthread_pipeline.ground_fcc import (
    _haversine_km,
    applicant_operator,
    build,
    dms_to_decimal,
    filing_outcome,
    load_tables,
    parse_date,
    split_records,
)

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "ibfs"
DATA_DATE = "2026-01-01"


@pytest.fixture(scope="module")
def doc():
    tables, _ = load_tables(FIXTURE)
    return build(tables, DATA_DATE)


def node(doc, node_id):
    return next(n for n in doc["nodes"] if n["id"] == node_id)


# --- parsing primitives -------------------------------------------------------------------------------------------


def test_dms_to_decimal_signs_and_blanks():
    assert dms_to_decimal("40", "30", "30.0", "N") == pytest.approx(40 + 30 / 60 + 30 / 3600)
    assert dms_to_decimal("100", "15", "15.0", "W") == pytest.approx(-(100 + 15 / 60 + 15 / 3600))
    assert dms_to_decimal("12", "10", "0.0", "S") == pytest.approx(-(12 + 10 / 60))
    assert dms_to_decimal("45", "0", "0.0", "E") == 45.0
    assert dms_to_decimal("0", "0", "0.0", "") is None  # IBFS writes zeros when no coordinates were given
    assert dms_to_decimal("0", "0", "0.0", "N") is None
    assert dms_to_decimal("91", "0", "0.0", "N") is None
    assert dms_to_decimal("x", "0", "0.0", "N") is None


def test_parse_date_handles_ibfs_timestamp_padding():
    assert parse_date("Jun  5 2025  6:41:51:053PM") == "2025-06-05"
    assert parse_date("Dec 17 1991 12:00:00:000AM") == "1991-12-17"
    assert parse_date("") is None
    assert parse_date("Not a date 2025") is None


def test_split_records_keeps_line_breaks_inside_fields():
    recs = list(split_records("a|b c\r\nd|^|\r\n\r\ne|f|^|\r\n"))
    assert recs == [["a", "b c\r\nd"], ["e", "f"]]


def test_operator_detection_is_exact_about_which_companies():
    assert applicant_operator("SpaceX Services, Inc.") == "SpaceX"
    assert applicant_operator("Space Exploration Holdings, LLC") == "SpaceX"
    assert applicant_operator("Starlink Services, LLC") == "SpaceX"
    assert applicant_operator("Kuiper Systems LLC") == "Amazon Leo"
    assert applicant_operator("STARLINK COMMUNICATIONS LLC") is None  # unrelated company
    assert applicant_operator("Space Exploration Technologies Corp.") is None  # launch/TT&C, not asked for


def test_status_mapping():
    d = DATA_DATE
    assert filing_outcome("LIC", "GRA", "ATPN", "2039-06-01", "2024-06-01", d) == "licensed"
    assert filing_outcome("MOD", "D/G", "ATPN", None, "2024-06-01", d) == "licensed"
    assert filing_outcome("LIC", "", "AFPN", None, None, d) == "filed"
    assert filing_outcome("STA", "", "AFP", None, None, d) == "filed"
    assert filing_outcome("LIC", "WTD", "ATPN", None, None, d) == "closed"
    assert filing_outcome("LIC", "DDA", "ATPN", None, None, d) == "closed"
    assert filing_outcome("STA", "RNA", "A/C", None, None, d) == "closed"
    assert filing_outcome("LIC", "GRA", "ATPN", "2025-12-31", "2015-01-01", d) == "closed"  # expired licence
    # STAs: granted and unexpired -> sta; expired -> closed; no expiry on file -> lapses 180 days after grant
    assert filing_outcome("STA", "GRA", "ATPN", "2026-02-01", "2025-12-10", d) == "sta"
    assert filing_outcome("STA", "GRA", "ATPN", "2024-07-09", "2024-05-10", d) == "closed"
    assert filing_outcome("STA", "GRA", "ATPN", None, "2025-12-10", d) == "sta"
    assert filing_outcome("STA", "GRA", "ATPN", None, "2025-01-01", d) == "closed"


def test_band_of_uses_the_range_midpoint():
    from starthread_pipeline.ground_fcc import band_of

    assert band_of(10.7, 12.7) == "Ku"
    assert band_of(17.8, 18.6) == "Ka"
    assert band_of(27.5, 30.0) == "Ka"
    assert band_of(37.5, 42.0) == "V"
    assert band_of(71.0, 76.0) == "E"
    assert band_of(3.7, 4.2) == "other"


def test_haversine_ten_arcseconds_is_about_309_m():
    assert _haversine_km((40.5, -100.25), (40.5 + 10 / 3600, -100.25)) == pytest.approx(0.309, abs=0.002)


# --- the fixture end to end ---------------------------------------------------------------------------------------


def test_counts_and_header(doc):
    c = doc["counts"]
    assert c["filings"] == 9  # 11 main rows minus the unrelated applicant and the SAT (space station) row
    assert c["placements"] == 7  # 6 sites with coordinates + 1 STA site; the all-zero blanket site is skipped
    assert c["nodes"] == 4
    assert c["closedSites"] == 1  # Gone, NV: its only filing was withdrawn
    assert c["unplacedFilings"] == 1  # the blanket licence has no coordinates and no sited call sign
    assert c["byOperator"] == {
        "SpaceX": {"licensed": 1, "sta": 1, "filed": 1},
        "Amazon Leo": {"licensed": 0, "sta": 0, "filed": 1},
    }
    assert doc["dataDate"] == DATA_DATE
    assert "public domain" in doc["attribution"]
    assert "not proof a site is built" in doc["coverage"]
    assert {n["source"] for n in doc["nodes"]} == {"FCC IBFS"}
    assert {n["licence"] for n in doc["nodes"]} == {"US Government work (public domain)"}
    assert {n["lastSeen"] for n in doc["nodes"]} == {DATA_DATE}
    assert {n["precisionKm"] for n in doc["nodes"]} == {0.01}
    assert doc["nodes"][0]["id"] == "fcc-E900002"  # sorted by operator, then status, then name


def test_same_callsign_and_nearby_filings_become_one_node(doc):
    n = node(doc, "fcc-E900001")
    # the licence (granted), its pending modification 10 arc-seconds north (309 m) and the STA extension that only
    # names the call sign in its description are one site; the granted licence supplies coordinates and antennas
    assert sorted(n["fileNumbers"]) == ["SESLIC2023010100001", "SESMOD2025030100002", "SESSTA2024050100003"]
    assert n["callSigns"] == ["E900001"]
    assert n["fileNumber"] == "SESLIC2023010100001"
    assert n["status"] == "licensed"
    assert n["kind"] == "gateway"
    assert n["operator"] == "SpaceX"
    assert n["name"] == "Testville Gateway"
    assert n["lat"] == pytest.approx(40.50833, abs=1e-5)
    assert n["lon"] == pytest.approx(-100.25417, abs=1e-5)
    assert n["filedDate"] == "2023-01-01"
    assert n["grantedDate"] == "2024-06-01"
    assert n["antennas"] == [{"count": 6, "diameterM": 2.4}, {"count": 8, "diameterM": 1.47}]
    # freq.dat links ranges to antennas 201 and 202 of this site: Ka up/down and E up/down, the duplicate E row once,
    # and the row for an unknown antenna (999) nowhere
    assert n["bands"] == ["E", "Ka"]
    assert n["frequencies"] == [
        {"band": "Ka", "direction": "down", "lowGHz": 17.8, "highGHz": 18.6},
        {"band": "Ka", "direction": "up", "lowGHz": 27.5, "highGHz": 29.1},
        {"band": "E", "direction": "down", "lowGHz": 71.0, "highGHz": 76.0},
        {"band": "E", "direction": "up", "lowGHz": 81.0, "highGHz": 86.0},
    ]


def test_site_beyond_half_km_stays_separate(doc):
    n = node(doc, "fcc-E900006")  # 20 arc-seconds (618 m) north of Testville Gateway
    assert n["status"] == "filed"
    assert n["fileNumbers"] == ["SESLIC2025060100010"]
    assert n["lat"] == pytest.approx(40.51389, abs=1e-5)
    assert n["grantedDate"] is None
    assert n["antennas"] == [{"count": 8, "diameterM": 1.85}]


def test_nearby_different_callsigns_merge_and_sta_outranks_pending(doc):
    n = node(doc, "fcc-E900003")  # STA site at 46N 110W; pending licence E900004 is 12 arc-seconds (371 m) away
    assert n["callSigns"] == ["E900003", "E900004"]
    assert sorted(n["fileNumbers"]) == ["SESLIC2025110100007", "SESSTA2025120100006"]
    assert n["status"] == "sta"
    assert n["kind"] == "unknown"  # neither filing says gateway
    assert n["name"] == "Elsewhere, MT"
    assert (n["lat"], n["lon"]) == (46.0, -110.0)
    assert n["grantedDate"] == "2025-12-10"
    assert n["filedDate"] == "2025-11-01"
    assert n["antennas"] == []


def test_kuiper_filing_with_southern_eastern_coordinates(doc):
    n = node(doc, "fcc-E900002")
    assert n["operator"] == "Amazon Leo"
    assert n["status"] == "filed"
    assert n["kind"] == "gateway"
    assert n["name"] == "Southtown Gateway"
    assert n["lat"] == pytest.approx(-12.16667, abs=1e-5)
    assert n["lon"] == 45.0
    assert n["antennas"] == [{"count": 6, "diameterM": 2.4}]


def test_unrelated_applicants_and_withdrawn_sites_are_absent(doc):
    ids = {n["id"] for n in doc["nodes"]}
    assert "fcc-E900008" not in ids  # STARLINK COMMUNICATIONS LLC is not SpaceX
    assert "fcc-E900005" not in ids  # withdrawn
    assert "fcc-E900009" not in ids  # blanket licence without a site
    assert not any(f.startswith("SATLOA") for n in doc["nodes"] for f in n["fileNumbers"])
