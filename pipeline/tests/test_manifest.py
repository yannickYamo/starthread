"""The publication manifest must distinguish files with the same name in different datasets."""

import hashlib
import json
from pathlib import Path

from starthread_pipeline import manifest


def test_manifest_covers_nested_assets_but_excludes_itself(tmp_path: Path, capsys):
    data = tmp_path / "data"
    (data / "leo").mkdir(parents=True)
    (data / "meta.json").write_text('{"count":2}')
    (data / "manifest.json").write_text("previous build")
    (data / "leo/meta.json").write_text('{"count":1}')
    (data / "fleet.bin").write_bytes(b"primary")
    (data / "leo/fleet.bin").write_bytes(b"secondary")
    assert manifest.main([tmp_path]) == 0
    doc = json.loads(capsys.readouterr().out)
    assert doc["count"] == 2
    assert set(doc["files"]) == {"meta.json", "fleet.bin", "leo/meta.json", "leo/fleet.bin"}
    assert doc["files"]["leo/fleet.bin"] == hashlib.sha256(b"secondary").hexdigest()
