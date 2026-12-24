import json
import math
from datetime import UTC, datetime
from pathlib import Path

import pytest

from starthread_pipeline.merge import merge
from starthread_pipeline.pack import XPDOTP, pack, unpack
from starthread_pipeline.validate import ValidationError, validate

RAW = Path(__file__).resolve().parents[2] / "raw"


def rec(nid, epoch, name=None, **kw):
    r = dict(
        OBJECT_NAME=name or f"STARLINK-{nid}",
        OBJECT_ID="2026-001A",
        EPOCH=epoch,
        MEAN_MOTION=15.1,
        ECCENTRICITY=0.0002,
        INCLINATION=53.2,
        RA_OF_ASC_NODE=10.0,
        ARG_OF_PERICENTER=20.0,
        MEAN_ANOMALY=30.0,
        EPHEMERIS_TYPE=0,
        CLASSIFICATION_TYPE="U",
        NORAD_CAT_ID=nid,
        ELEMENT_SET_NO=1,
        REV_AT_EPOCH=1,
        BSTAR=1e-4,
        MEAN_MOTION_DOT=0.0,
        MEAN_MOTION_DDOT=0.0,
    )
    r.update(kw)
    return r


def test_merge_prefers_newer_supgp_and_keeps_both_only_sets():
    gp = [rec(1, "2026-10-13T00:00:00"), rec(2, "2026-10-13T12:00:00"), rec(3, "2026-10-13T00:00:00")]
    sg = [
        rec(1, "2026-10-13T06:00:00", RMS="0.2"),
        rec(2, "2026-10-13T06:00:00", RMS="0.2"),
        rec(4, "2026-10-13T06:00:00", RMS="0.3"),
    ]
    m, c = merge(gp, sg)
    by = {r["NORAD_CAT_ID"]: r for r in m}
    assert by[1]["_source"] == "supgp" and by[1]["_rms_km"] == 0.2
    assert by[2]["_source"] == "gp"  # GP epoch newer
    assert by[3]["_source"] == "gp-only" and by[4]["_source"] == "supgp-only"
    assert c == {
        "gp": 3,
        "supgp": 3,
        "overlap": 2,
        "gp_only": 1,
        "supgp_only": 1,
        "chose_supgp": 1,
        "chose_gp": 1,
        "merged": 4,
    }


def test_validate_rejects_duplicates_future_epochs_and_drift():
    now = datetime(2026, 10, 14, tzinfo=UTC)
    ok = [rec(1, "2026-10-13T00:00:00"), rec(2, "2026-10-13T00:00:00")]
    assert validate(ok, now=now)["count"] == 2
    with pytest.raises(ValidationError):
        validate([*ok, rec(1, "2026-10-13T00:00:00")], now=now)
    with pytest.raises(ValidationError):
        validate([rec(1, "2026-10-20T00:00:00")], now=now)
    with pytest.raises(ValidationError):
        validate(ok, now=now, previous_count=100)
    with pytest.raises(ValidationError):
        validate([rec(1, "2026-10-13T00:00:00", MEAN_MOTION=2.0)], now=now)


def test_pack_round_trip(tmp_path):
    gp = [rec(44714, "2026-10-13T19:26:54.178656"), rec(100001, "2026-10-14T03:16:41.999981", RMS="0.233")]
    m, c = merge(gp, [])
    m[1]["_source"] = "supgp"
    m[1]["_rms_km"] = 0.233
    v = validate(m, now=datetime(2026, 10, 14, 6, tzinfo=UTC))
    meta = pack(m, tmp_path, c, v, {})
    back = unpack(tmp_path / "fleet.bin")
    assert [b["NORAD_CAT_ID"] for b in back] == [44714, 100001]
    assert back[0]["name"] == 44714 and back[1]["rms_km"] == 0.23 and back[1]["source"] == "supgp"
    assert math.isclose(back[0]["no_kozai"], 15.1 / XPDOTP, rel_tol=1e-6)
    assert math.isclose(back[0]["inclo"], math.radians(53.2), rel_tol=1e-6)
    # JD of 2026-10-13T19:26:54.178656 ≈ 2461327.31035
    assert abs(back[0]["epochJd"] - 2461327.3103) < 1e-3
    assert abs(back[0]["epochJd"] - 2461327.31035) < 1e-4  # f32 minutes keep ~8 ms
    assert meta["count"] == 2 and (tmp_path / "meta.json").exists()


@pytest.mark.skipif(
    not all((RAW / name).exists() for name in ("gp.json", "supgp.json")), reason="fixtures not downloaded"
)
def test_real_fixture_merge_counts_are_published():
    gp = json.loads((RAW / "gp.json").read_text())
    sg = json.loads((RAW / "supgp.json").read_text())
    m, c = merge(gp, sg)
    assert c["merged"] == len({r["NORAD_CAT_ID"] for r in gp} | {r["NORAD_CAT_ID"] for r in sg})
    assert c["gp_only"] + c["supgp_only"] + c["overlap"] == c["merged"]
    # raw/ is refetched during the day; judge "future" against the fetch time (the file's mtime), not a fixed clock
    fetched = datetime.fromtimestamp(max(p.stat().st_mtime for p in (RAW / "gp.json", RAW / "supgp.json")), UTC)
    v = validate(m, now=fetched)
    assert v["count"] == len(m) > 0


def test_sample_fixture_matches_committed_expectations(tmp_path):
    """Compare the packer with the same frozen artifact used by the browser decoder tests."""

    fixtures = Path(__file__).resolve().parents[2] / "fixtures"
    gp = [rec(44714, "2026-10-13T19:26:54.178656"), rec(100001, "2026-10-14T03:16:41.999981", RMS="0.233")]
    m, c = merge(gp, [])
    m[1]["_source"] = "supgp"
    m[1]["_rms_km"] = 0.233
    v = validate(m, now=datetime(2026, 10, 14, 6, tzinfo=UTC))
    pack(m, tmp_path, c, v, {})
    expected = [
        {"NORAD_CAT_ID": b["NORAD_CAT_ID"], "epochJd": b["epochJd"], "inclo": b["inclo"], "no_kozai": b["no_kozai"]}
        for b in unpack(tmp_path / "fleet.bin")
    ]
    actual = (tmp_path / "fleet.bin").read_bytes()
    frozen = (fixtures / "fleet_sample.bin").read_bytes()
    # The build clock occupies bytes 10 through 17. Every orbital field must match.
    assert actual[:10] + actual[18:] == frozen[:10] + frozen[18:]
    committed = json.loads((fixtures / "fleet_sample.json").read_text())
    for a, b in zip(committed, expected, strict=True):
        assert a["NORAD_CAT_ID"] == b["NORAD_CAT_ID"]
        assert abs(a["epochJd"] - b["epochJd"]) < 1e-6
        assert a["inclo"] == pytest.approx(b["inclo"])
        assert a["no_kozai"] == pytest.approx(b["no_kozai"])


@pytest.mark.parametrize("offset", [0, 4])
def test_unpack_rejects_bad_magic_or_version(tmp_path, offset):
    payload = bytearray((Path(__file__).resolve().parents[2] / "fixtures/fleet_sample.bin").read_bytes())
    payload[offset] ^= 1
    path = tmp_path / "fleet.bin"
    path.write_bytes(payload)
    with pytest.raises(ValueError):
        unpack(path)
