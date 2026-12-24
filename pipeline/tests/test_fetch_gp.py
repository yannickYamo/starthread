"""Exercise acquisition without contacting a provider or consuming its request allowance."""

import httpx
import pytest

from starthread_pipeline.fetch_gp import fetch_once


@pytest.mark.parametrize(
    "payload", [[], "NORAD_CAT_ID", ["NORAD_CAT_ID"], [{"NORAD_CAT_ID": 1}, None], [{"NORAD_CAT_ID": 1}, {}]]
)
def test_bad_records_preserve_the_previous_payload(monkeypatch, tmp_path, payload):
    out = tmp_path / "gp.json"
    out.write_bytes(b"previous")
    monkeypatch.setattr(httpx, "get", lambda *args, **kwargs: httpx.Response(200, json=payload))
    assert fetch_once("gp", "https://example.invalid/", out)["status"] == "bad-payload"
    assert out.read_bytes() == b"previous"


@pytest.mark.parametrize("code", [403, 503])
def test_provider_refusal_is_never_retried(monkeypatch, tmp_path, code):
    calls = []

    def refused(url, **kwargs):
        calls.append(url)
        return httpx.Response(code)

    monkeypatch.setattr(httpx, "get", refused)
    out = tmp_path / "gp.json"
    assert fetch_once("gp", "https://example.invalid/", out)["status"] == "skipped"
    assert calls == ["https://example.invalid/"]
    assert not out.exists()
