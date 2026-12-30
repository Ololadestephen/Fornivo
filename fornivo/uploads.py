"""Private, in-memory intake. Never extract an incoming ZIP to the filesystem."""

import hashlib
import stat
import zlib
from dataclasses import dataclass
from io import BytesIO
from pathlib import PurePosixPath
from zipfile import ZIP_DEFLATED, ZIP_STORED, BadZipFile, ZipFile, ZipInfo

from fornivo.box import Pin
from fornivo.ledger import Ledger
from fornivo.opc import MAX_FILE
from fornivo.release import Candidate, Currentness, assemble, digest
from fornivo.scope import Blocked, portable, require, workbook_path
from fornivo.workflow import ReleaseActions, View, state
from fornivo.xlsx import classify

MAX_UPLOAD = 2 * MAX_FILE + 2**16
MAX_MEMBERS = 26
UPLOAD = "upload"


@dataclass(frozen=True)
class NeedsSource:
    report: str
    target: str


def member_path(item: ZipInfo) -> str:
    name = item.filename.removesuffix("/")
    kind = stat.S_IFMT(item.external_attr >> 16)
    require(
        item.filename == item.orig_filename
        and not item.flag_bits & 1
        and item.compress_type in (ZIP_DEFLATED, ZIP_STORED)
        and kind in (0, stat.S_IFDIR if item.is_dir() else stat.S_IFREG),
        "Use ordinary files and folders in an unencrypted ZIP.",
    )
    if item.is_dir():
        require(item.file_size == 0, "Invalid ZIP directory.")
        return portable(name)
    require(0 < item.file_size <= MAX_FILE, "Each workbook must be at most 8 MiB.")
    return workbook_path(name)


def unpack(data: bytes) -> dict[str, bytes]:
    require(
        0 < len(data) <= MAX_UPLOAD and data.startswith(b"PK\x03\x04"),
        "Invalid or oversized ZIP.",
    )
    files = {}
    names = set()
    try:
        with ZipFile(BytesIO(data)) as archive:
            require(len(archive.infolist()) <= MAX_MEMBERS, "Too many ZIP entries.")
            for item in archive.infolist():
                path = member_path(item)
                require(
                    path.casefold() not in names, "Duplicate or ambiguous ZIP path."
                )
                names.add(path.casefold())
                if not item.is_dir():
                    require(
                        len(files) < 2,
                        "Include only the report and its source in the ZIP.",
                    )
                    files[path] = archive.read(item)
    except (
        BadZipFile,
        NotImplementedError,
        EOFError,
        UnicodeError,
        zlib.error,
        LookupError,
    ) as exc:
        raise Blocked(
            "Unable to read this ZIP. Check the archive and try again."
        ) from exc
    require(len(files) == 2, "The ZIP must contain the linked report and its source.")
    return files


def pin(path: str, data: bytes) -> Pin:
    version = digest(data)
    return Pin(
        path=path,
        id="upload:" + path,
        parent=str(PurePosixPath(path).parent),
        version=version,
        etag="",
        size=len(data),
        sha1=hashlib.sha1(data, usedforsecurity=False).hexdigest(),
        sha256=version,
    )


def resolve(
    files: dict[str, bytes], *, packed: bool = False
) -> Candidate | NeedsSource:
    """A loose source may be placed at the report's exact relative target."""
    require(
        1 <= len(files) <= 2, "Choose a report and one linked source, or a single ZIP."
    )
    require(
        len({path.casefold() for path in files}) == len(files),
        "Ambiguous workbook names.",
    )
    reports = []
    for path, data in files.items():
        workbook_path(path)
        require(packed or "/" not in path, "Choose files without directory prefixes.")
        book = classify(data)
        if book.target:
            reports.append((path, book))
    require(
        len(reports) == 1, "Choose one linked XLSX report and its plain numeric source."
    )
    report, book = reports[0]
    target = workbook_path(str(PurePosixPath(report).parent / book.target))
    require(
        target.casefold() != report.casefold(), "The report cannot reference itself."
    )
    if len(files) == 1:
        return NeedsSource(report, target)
    source = next(name for name in files if name != report)
    expected = target if packed else PurePosixPath(target).name
    require(
        source == expected,
        f"Expected {expected}. Select the source named in the report.",
    )
    return assemble(
        UPLOAD,
        pin(report, files[report]),
        files[report],
        book,
        pin(target, files[source]),
        files[source],
    )


class Uploads(ReleaseActions):
    """A version is the exact uploaded content. No claim about external changes."""

    def __init__(self, ledger: Ledger):
        self.ledger = ledger

    def open(self, key: str) -> View:
        record = self.ledger.read(key)
        m = record.manifest
        require(m.root == UPLOAD, "Expected an upload.")
        latest = next(self.ledger.manifests_for(m.report.path))
        status = (
            Currentness.CURRENT
            if latest.identity == m.identity
            else Currentness.OUTDATED
        )
        if status == Currentness.CURRENT:
            restored = resolve(unpack(record.archive), packed=True)
            require(
                isinstance(restored, Candidate) and restored.manifest == m,
                "Uploaded workbooks changed.",
            )
        return state(self.ledger.append(record, "CHECK", {"currentness": status}))


def receive(entries: list[dict], body: bytes) -> Candidate | NeedsSource:
    """The binary body concatenates the selected files in the declared order."""
    require(
        isinstance(entries, list)
        and 1 <= len(entries) <= 2
        and len(body) <= MAX_UPLOAD,
        "Choose up to two workbooks or one ZIP.",
    )
    files = {}
    offset = 0
    for item in entries:
        name = portable(item["name"])
        size = item["size"]
        require("/" not in name and name not in files, "Choose distinct file names.")
        require(
            type(size) is int and 0 < size <= len(body) - offset, "Incomplete upload."
        )
        files[name] = body[offset : offset + size]
        offset += size
    require(offset == len(body), "Unexpected upload data.")
    if len(files) == 1 and name.lower().endswith(".zip"):
        return resolve(unpack(body), packed=True)
    return resolve(files)
