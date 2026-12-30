"""Strict UTF-8 delimited tables. Verify structure and bytes, never formulas."""

import csv
import re
import unicodedata
from dataclasses import dataclass
from io import BytesIO, StringIO
from pathlib import PurePosixPath
from zipfile import ZIP_STORED, ZipFile, ZipInfo

from fornivo.release import digest
from fornivo.scope import Blocked, portable, require

DELIMITERS = {".csv": ",", ".tsv": "\t"}
MAX_TABLE = 2 * 1024 * 1024


def check_field(field: str) -> None:
    text = unicodedata.normalize("NFKC", field)
    require(
        len(text) <= 32767
        and text.isprintable()
        and not any(ch in text for ch in '";,'),
        "Use plain cells without embedded quotes, separators or control characters.",
    )
    stripped = text.lstrip()
    if stripped.startswith(("=", "+", "-", "@")):
        require(
            bool(re.fullmatch(r"[+-][0-9]+(?:\.[0-9]+)?", stripped)),
            "Formula-like fields are unsupported. Export plain data only.",
        )


def inspect_table(name: str, data: bytes) -> dict:
    kind = PurePosixPath(portable(name)).suffix.lower()
    require(kind in DELIMITERS and "/" not in name, "Choose one CSV or TSV file.")
    require(0 < len(data) <= MAX_TABLE, "Choose a table up to 2 MiB.")
    width = count = 0
    try:
        stream = StringIO(data.decode("utf-8-sig"), newline="")
        reader = csv.reader(stream, delimiter=DELIMITERS[kind], strict=True)
        for count, row in enumerate(reader, 1):
            if count == 1:
                width = len(row)
            require(
                1 <= width <= 256 and width == len(row),
                "Each row needs the same number of fields (1–256).",
            )
            require(
                count <= 50000 and count * width <= 200000,
                "Limit tables to 50,000 rows and 200,000 cells.",
            )
            for field in row:
                check_field(field)
    except (csv.Error, UnicodeError) as exc:
        raise Blocked("Choose a well-formed UTF-8 table.") from exc
    require(count > 0, "The table is empty.")
    return {
        "format": kind[1:].upper(),
        "rows": count,
        "columns": width,
        "sha256": digest(data),
    }


@dataclass(frozen=True)
class Table:
    name: str
    data: bytes
    summary: dict

    def archive(self) -> bytes:
        output = BytesIO()
        with ZipFile(output, "w") as archive:
            entry = ZipInfo(self.name)
            entry.create_system = 3
            entry.external_attr = 0o100600 << 16
            archive.writestr(entry, self.data)
        return output.getvalue()


def check_table(name: str, payload: bytes, *, packed: bool) -> dict:
    data = payload
    if packed:
        with ZipFile(BytesIO(payload)) as archive:
            (entry,) = archive.infolist()
            require(
                entry.filename == name
                and entry.compress_type == ZIP_STORED
                and entry.file_size <= MAX_TABLE,
                "Unexpected table archive.",
            )
            data = archive.read(entry)
    return {"payload": digest(payload), "table": inspect_table(name, data)}
