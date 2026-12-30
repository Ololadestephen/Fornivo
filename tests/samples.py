"""Small synthetic OOXML variations for local tests only."""

import hashlib
import json
from io import BytesIO
from zipfile import ZipFile, ZipInfo

from gate0.fixture import REPORT, SOURCE, package

REPORT_PATH = "May/Forecast.xlsx"
SOURCE_PATH = "May/Data Files/Scale.xlsx"


def rewrite(
    data: bytes, changes: dict[str, str], extra: dict[str, bytes] | None = None
) -> bytes:
    out = BytesIO()
    with ZipFile(BytesIO(data)) as original, ZipFile(out, "w") as updated:
        for name in original.namelist():
            text = original.read(name).decode()
            for old, new in changes.items():
                text = text.replace(old, new)
                name = name.replace(old, new)
            updated.writestr(ZipInfo(name), text)
        for name, content in (extra or {}).items():
            updated.writestr(ZipInfo(name), content)
    return out.getvalue()


def sample(rate: int = 3, *, fresh: bool = False) -> dict[str, bytes]:
    pair = package(rate, fresh=fresh)
    report = rewrite(
        pair[REPORT],
        {
            SOURCE: "Data%20Files/Scale.xlsx",
            "externalLink1.xml": "lookup72.xml",
            "rId2": "SourceLink",
            "rId1": "OtherKey",
            "[1]Sheet1!A1*10": "'[1]FX Rates'!$D$8*10",
            'r="1"': 'r="5"',
            'r="A1"': 'r="C5"',
            'val="Sheet1"': 'val="FX Rates"',
        },
    )
    source = rewrite(
        pair[SOURCE], {"Sheet1": "FX Rates", 'r="1"': 'r="8"', 'r="A1"': 'r="D8"'}
    )
    return {REPORT_PATH: report, SOURCE_PATH: source}


def snapshot(directory, rate=3, *, fresh=False):
    rows = [
        {"id": "11", "parent": "10", "kind": "folder", "name": "May"},
        {"id": "12", "parent": "11", "kind": "folder", "name": "Data Files"},
    ]
    for index, (name, data) in enumerate(sample(rate, fresh=fresh).items()):
        path = directory / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        rows.append(
            {
                "id": str(20 + index),
                "parent": str(11 + index),
                "kind": "file",
                "name": path.name,
                "version": str(rate if index else 1),
                "sha1": hashlib.sha1(data, usedforsecurity=False).hexdigest(),
                "size": len(data),
                "etag": "0",
            }
        )
    (directory / "box.json").write_text(json.dumps({"root": "10", "items": rows}))


def calculation_sample(directory, *, fresh=False):
    """Give the external cache a D8 entry matching the referenced source cell."""
    snapshot(directory, fresh=fresh)
    path = directory / REPORT_PATH
    data = rewrite(
        path.read_bytes(), {'<row r="5"><cell r="C5"': '<row r="8"><cell r="D8"'}
    )
    path.write_bytes(data)
    meta = directory / "box.json"
    info = json.loads(meta.read_bytes())
    info["items"][2].update(
        size=len(data), sha1=hashlib.sha1(data, usedforsecurity=False).hexdigest()
    )
    meta.write_text(json.dumps(info))
