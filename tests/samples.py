"""Small synthetic OOXML variations for local tests only."""

from io import BytesIO
from zipfile import ZipFile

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
            updated.writestr(name, text)
        for name, content in (extra or {}).items():
            updated.writestr(name, content)
    return out.getvalue()


def sample(rate: int = 3) -> dict[str, bytes]:
    pair = package(rate)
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
