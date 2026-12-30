"""Immutable delivery plans and byte-stable two-workbook archives."""

import json
from dataclasses import asdict, dataclass, replace
from enum import StrEnum
from hashlib import sha256
from io import BytesIO
from pathlib import PurePosixPath
from zipfile import ZIP_STORED, ZipFile, ZipInfo

from fornivo.box import BoxReader, Pin, fetch, locate
from fornivo.scope import Blocked, Changed, Missing, require, workbook_path
from fornivo.xlsx import Check, Workbook, inspect


class Currentness(StrEnum):
    CURRENT = "CURRENT"
    OUTDATED = "OUTDATED"
    BLOCKED = "BLOCKED"
    UNKNOWN = "UNKNOWN"


class Readiness(StrEnum):
    UNVERIFIED = "UNVERIFIED"
    BLOCKED = "BLOCKED"
    REFRESH_REQUIRED = "REFRESH REQUIRED"
    VERIFIED = "VERIFIED ON TESTED ENGINE"


def canonical(value: object) -> bytes:
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), allow_nan=False
    ).encode()


def digest(data: bytes) -> str:
    return sha256(data).hexdigest()


@dataclass(frozen=True)
class Manifest:
    root: str
    report: Pin
    source: Pin
    checks: tuple[Check, ...]
    archive_sha256: str
    artifact: str = "unchanged originals"
    schema: int = 1

    @property
    def identity(self) -> str:
        return digest(canonical(asdict(self)))

    @property
    def paths(self) -> tuple[str, str]:
        return self.report.path, self.source.path


@dataclass(frozen=True)
class Candidate:
    manifest: Manifest
    report: bytes
    source: bytes

    def archive(self) -> bytes:
        m = self.manifest
        data = _archive(m.report, self.report, m.source, self.source)
        require(digest(data) == m.archive_sha256, "Package digest mismatch")
        return data


def _archive(
    report: Pin, report_bytes: bytes, source: Pin, source_bytes: bytes
) -> bytes:
    require(
        report.path.casefold() != source.path.casefold() and report.id != source.id,
        "Report cannot depend on itself",
    )
    out = BytesIO()
    with ZipFile(out, "w", compression=ZIP_STORED) as archive:
        for pin, data in ((report, report_bytes), (source, source_bytes)):
            require(
                len(data) == pin.size and digest(data) == pin.sha256,
                "Changed package bytes",
            )
            entry = ZipInfo(workbook_path(pin.path))
            entry.create_system = 3
            entry.external_attr = 0o100600 << 16
            archive.writestr(entry, data)
    with ZipFile(out) as archive:
        require(
            archive.namelist() == [report.path, source.path]
            and archive.read(report.path) == report_bytes
            and archive.read(source.path) == source_bytes,
            "Archive readback failed",
        )
    return out.getvalue()


def _confirm(reader: BoxReader, root: str, pin: Pin) -> None:
    current = locate(reader, root, pin.path)
    if (
        current.id,
        current.parent,
        current.version,
        current.etag,
        current.size,
        current.sha1.lower() if isinstance(current.sha1, str) else None,
    ) != (pin.id, pin.parent, pin.version, pin.etag, pin.size, pin.sha1):
        raise Changed("Inventory changed before the check finished")


def prepare(reader: BoxReader, root: str, report_path: str) -> Candidate:
    report, original = fetch(reader, root, report_path)
    workbook = inspect(original)
    if not workbook.target:
        raise Blocked("Expected a linked XLSX report")
    path = workbook_path(str(PurePosixPath(report.path).parent / workbook.target))
    require(path.casefold() != report.path.casefold(), "Self reference")
    source, dependency = fetch(reader, root, path)
    candidate = assemble(root, report, original, workbook, source, dependency)
    _confirm(reader, root, report)
    _confirm(reader, root, source)
    return candidate


def assemble(
    root: str,
    report: Pin,
    original: bytes,
    workbook: Workbook,
    source: Pin,
    dependency: bytes,
) -> Candidate:
    require(
        workbook.target is not None
        and source.path == str(PurePosixPath(report.path).parent / workbook.target),
        "Wrong linked source path",
    )
    numbers = inspect(dependency, source=True).numbers
    for check in workbook.checks:
        if (check.source_sheet, check.source_cell) not in numbers:
            raise Missing("Referenced source sheet or numeric cell is missing")
    package = _archive(report, original, source, dependency)
    checks = tuple(
        replace(check, source_value=numbers[check.source_sheet, check.source_cell])
        for check in workbook.checks
    )
    manifest = Manifest(root, report, source, checks, digest(package))
    return Candidate(manifest, original, dependency)


def recheck(reader: BoxReader, manifest: Manifest) -> Currentness:
    try:
        for pin in (manifest.report, manifest.source):
            actual, _ = fetch(reader, manifest.root, pin.path)
            if actual != pin:
                return Currentness.OUTDATED
        _confirm(reader, manifest.root, manifest.report)
        _confirm(reader, manifest.root, manifest.source)
    except Changed:
        return Currentness.OUTDATED
    except Missing:
        return Currentness.BLOCKED
    except (Blocked, OSError):
        return Currentness.UNKNOWN
    return Currentness.CURRENT
