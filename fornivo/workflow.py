"""Review, exact scope consent, evidence, then separate export consent."""

import os
from abc import ABC, abstractmethod
from dataclasses import asdict, dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

from fornivo.box import BoxReader
from fornivo.evidence import historical
from fornivo.ledger import Ledger, Record
from fornivo.release import Currentness, Readiness, canonical, digest, prepare, recheck
from fornivo.scope import Blocked, require


@dataclass(frozen=True)
class View:
    record: Record
    currentness: Currentness
    readiness: Readiness
    scope_approved: bool
    export_approved: bool
    proof: dict | None


def state(record: Record) -> View:
    current = Currentness.UNKNOWN
    ready = Readiness.UNVERIFIED
    scope = approved = False
    proof = None
    for event in record.events:
        kind, data = event["kind"], event["detail"]
        if kind == "CHECK":
            current = Currentness(data["currentness"])
            if current != Currentness.CURRENT:
                scope = approved = False
        elif kind == "SCOPE":
            scope = True
            approved = False
        elif kind == "DECLINED":
            scope = approved = False
        elif kind == "EVIDENCE":
            ready = Readiness(data["readiness"])
            proof = data
            approved = False
        elif kind in ("FAILED", "VERIFYING"):
            ready = Readiness.BLOCKED if kind == "FAILED" else Readiness.UNVERIFIED
            proof = None
            approved = False
        elif kind == "APPROVED":
            approved = scope and proof is not None and data == _consent(record, proof)
    return View(record, current, ready, scope, approved, proof)


def _consent(record: Record, proof: dict) -> dict:
    return {
        "manifest": record.manifest.identity,
        "paths": list(record.manifest.paths),
        "proof": digest(canonical(proof)),
        "readiness": proof["readiness"],
        "archive": record.manifest.archive_sha256,
    }


def _publish(destination: Path, data: bytes) -> None:
    require(destination.suffix.lower() == ".zip", "Choose a new ZIP filename")
    with TemporaryDirectory(dir=destination.parent) as tmp:
        staging = Path(tmp) / "archive"
        with staging.open("xb") as out:
            os.fchmod(out.fileno(), 0o600)
            out.write(data)
            out.flush()
            os.fsync(out.fileno())
        require(staging.read_bytes() == data, "Archive write failed")
        destination.hardlink_to(staging)


class ReleaseActions(ABC):
    ledger: Ledger

    @abstractmethod
    def open(self, key: str) -> View:
        """Revalidate the release against its input provider."""

    def current(self, key: str) -> View:
        view = self.open(key)
        require(
            view.currentness == Currentness.CURRENT,
            "Inputs unavailable or changed. Review a new release.",
        )
        return view

    def scope(self, key: str, identity: str, paths: tuple[str, ...]) -> View:
        view = self.current(key)
        m = view.record.manifest
        if m.identity != identity or m.paths != paths:
            self.ledger.append(view.record, "DECLINED", {})
            raise Blocked("Approve both whole workbooks exactly as reviewed")
        return state(
            self.ledger.append(
                view.record, "SCOPE", {"manifest": identity, "paths": list(paths)}
            )
        )

    def decline(self, key: str) -> View:
        return state(self.ledger.append(self.ledger.read(key), "DECLINED", {}))

    def import_proof(
        self, key: str, folder: Path, index_digest: str, case: str
    ) -> View:
        view = self.current(key)
        require(view.scope_approved, "Review the entire file list first")
        try:
            result = historical(view.record.manifest, folder, index_digest, case)
        except (Blocked, OSError):
            self.ledger.append(
                view.record, "FAILED", {"reason": "Evidence mismatch or unavailable"}
            )
            raise
        return state(self.ledger.append(view.record, "EVIDENCE", asdict(result)))

    def approve_export(self, shown: View, *, accept_refresh: bool = False) -> View:
        view = self.current(shown.record.id)
        require(
            view.scope_approved
            and view.proof is not None
            and view.proof == shown.proof
            and view.record.manifest.identity == shown.record.manifest.identity,
            "Independent proof and review required",
        )
        require(
            view.readiness == Readiness.VERIFIED
            or (
                view.readiness == Readiness.REFRESH_REQUIRED and accept_refresh is True
            ),
            "Explicitly acknowledge REFRESH REQUIRED",
        )
        return state(
            self.ledger.append(
                view.record, "APPROVED", _consent(view.record, view.proof)
            )
        )

    def export(self, key: str, destination: Path) -> str:
        view = self.current(key)
        require(
            view.export_approved and view.scope_approved,
            "Exact export approval required",
        )
        archive = view.record.archive
        require(
            digest(archive) == view.record.manifest.archive_sha256, "Archive changed"
        )
        checksum = view.record.manifest.archive_sha256
        with self.ledger.pending(view.record, "EXPORTED", {"archive": checksum}):
            _publish(destination, archive)
        return checksum


class Releases(ReleaseActions):
    def __init__(self, ledger: Ledger, reader: BoxReader):
        self.ledger = ledger
        self.reader = reader

    def review(self, report: str) -> View:
        plan = prepare(self.reader, self.reader.root, report)
        key = self.ledger.create(plan)
        return self.open(key)

    def open(self, key: str) -> View:
        record = self.ledger.read(key)
        result = recheck(self.reader, record.manifest)
        return state(self.ledger.append(record, "CHECK", {"currentness": result.value}))
