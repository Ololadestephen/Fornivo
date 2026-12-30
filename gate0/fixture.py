"""Deterministic, synthetic Gate 0 inputs. No user workbook parsing or editing."""

from hashlib import sha256
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

SHEET = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PACKAGE = "http://schemas.openxmlformats.org/package/2006"
MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml"
REPORT = "Report.xlsx"
SOURCE = "Inputs/Rates.xlsx"
FORMULA = "[1]Sheet1!A1*10"


def _relation(kind: str, target: str, number: int = 1, external: bool = False) -> str:
    mode = ' TargetMode="External"' if external else ""
    return (
        f'<Relationship Id="rId{number}" Type="{REL}/{kind}" Target="{target}"{mode}/>'
    )


def _relationships(*items: str) -> str:
    return f'<Relationships xmlns="{PACKAGE}/relationships">{"".join(items)}</Relationships>'


def _archive(parts: dict[str, str]) -> bytes:
    data = BytesIO()
    with ZipFile(data, "w") as archive:
        for name, xml in parts.items():
            archive.writestr(ZipInfo(name), xml, compress_type=ZIP_DEFLATED)
    return data.getvalue()


def _workbook(value: int, *, linked: bool) -> bytes:
    overrides = {
        "xl/workbook.xml": "sheet.main",
        "xl/worksheets/sheet1.xml": "worksheet",
    }
    links = [_relation("worksheet", "worksheets/sheet1.xml")]
    parts = {
        "_rels/.rels": _relationships(_relation("officeDocument", "xl/workbook.xml"))
    }
    reference = formula = ""
    if linked:
        overrides["xl/externalLinks/externalLink1.xml"] = "externalLink"
        reference = (
            '<externalReferences><externalReference r:id="rId2"/></externalReferences>'
        )
        formula = f"<f>{FORMULA}</f>"
        links.append(_relation("externalLink", "externalLinks/externalLink1.xml", 2))
        parts["xl/externalLinks/_rels/externalLink1.xml.rels"] = _relationships(
            _relation("externalLinkPath", SOURCE, external=True)
        )
        parts["xl/externalLinks/externalLink1.xml"] = (
            f'<externalLink xmlns="{SHEET}" xmlns:r="{REL}"><externalBook r:id="rId1">'
            '<sheetNames><sheetName val="Sheet1"/></sheetNames>'
            '<sheetDataSet><sheetData sheetId="0"><row r="1">'
            f'<cell r="A1" t="n"><v>{value // 10}</v></cell></row>'
            "</sheetData></sheetDataSet></externalBook></externalLink>"
        )
    parts["[Content_Types].xml"] = (
        f'<Types xmlns="{PACKAGE}/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        + "".join(
            f'<Override PartName="/{path}" ContentType="{MIME}.{kind}+xml"/>'
            for path, kind in overrides.items()
        )
        + "</Types>"
    )
    parts["xl/_rels/workbook.xml.rels"] = _relationships(*links)
    parts["xl/workbook.xml"] = (
        f'<workbook xmlns="{SHEET}" xmlns:r="{REL}"><sheets>'
        '<sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>'
        f'{reference}<calcPr calcId="191029" calcMode="auto"/></workbook>'
    )
    parts["xl/worksheets/sheet1.xml"] = (
        f'<worksheet xmlns="{SHEET}"><sheetData><row r="1"><c r="A1" t="n">'
        f"{formula}<v>{value}</v></c></row></sheetData></worksheet>"
    )
    return _archive(parts)


def package(rate: int | None, *, fresh: bool = False) -> dict[str, bytes]:
    if rate not in (None, 3, 4):
        raise ValueError("Unsupported synthetic input")
    files = {REPORT: _workbook(30 if fresh else 20, linked=True)}
    if rate is not None:
        files[SOURCE] = _workbook(rate, linked=False)
    return files


def hashes(files: dict[str, bytes]) -> dict[str, str]:
    return {path: sha256(data).hexdigest() for path, data in files.items()}


def write_once(path: Path, content: bytes) -> None:
    """Publish complete evidence on one filesystem, refusing any overwrite."""
    with TemporaryDirectory(dir=path.parent) as temp:
        staged = Path(temp) / "pending"
        with staged.open("xb") as stream:
            stream.write(content)
        path.hardlink_to(staged)


def stage(root: Path, files: dict[str, bytes]) -> None:
    if set(files) not in ({REPORT}, {REPORT, SOURCE}):
        raise ValueError("Unexpected fixture paths")
    for name, content in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        write_once(path, content)
