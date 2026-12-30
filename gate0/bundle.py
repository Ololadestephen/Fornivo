"""Pin and replay the exact two-file Gate 0 delivery, without opening arbitrary ZIPs."""

from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile, ZipInfo

from gate0.fixture import REPORT, SOURCE, package, write_once


def _encode(files: dict[str, bytes]) -> bytes:
    buffer = BytesIO()
    with ZipFile(buffer, "w", compression=ZIP_STORED) as archive:
        for name in (REPORT, SOURCE):
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100600 << 16
            archive.writestr(entry, files[name])
    return buffer.getvalue()


def open_pinned(path: Path, digest: str, rate: int) -> dict[str, bytes]:
    """Check the whole archive against both its receipt and the fixture before parsing."""
    if rate not in (3, 4):
        raise ValueError("Expected rate 3 or 4")
    expected = package(rate)
    canonical = _encode(expected)
    with path.open("rb") as source:
        data = source.read(len(canonical) + 1)
    if sha256(data).hexdigest() != digest or data != canonical:
        raise ValueError("Unexpected ZIP digest, contents or layout")
    with ZipFile(BytesIO(data)) as archive:
        return {name: archive.read(name) for name in (REPORT, SOURCE)}


def preserve(path: Path, files: dict[str, bytes], rate: int) -> str:
    if rate not in (3, 4) or files != package(rate):
        raise ValueError("Only the approved synthetic report and source can be bundled")
    data = _encode(files)
    digest = sha256(data).hexdigest()
    write_once(path, data)
    if open_pinned(path, digest, rate) != files:
        raise ValueError("ZIP readback mismatch")
    return digest
