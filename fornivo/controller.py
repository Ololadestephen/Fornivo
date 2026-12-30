"""M2 transport contract and offline rehearsal. No provider implementation in M1."""

from contextlib import AbstractContextManager
from dataclasses import asdict, dataclass
from io import BytesIO
from typing import Literal, Protocol
from zipfile import ZipFile

from fornivo.release import digest
from fornivo.scope import Blocked, require
from fornivo.workflow import Releases, View


@dataclass(frozen=True)
class Isolation:
    worker: str
    template: str
    checkpoint: str
    ephemeral: bool
    egress_denied: bool
    box_denied: bool
    usable_grants: int


@dataclass(frozen=True)
class Job:
    case: Literal["missing", "bundle"]
    payload: bytes
    sha256: str
    report_path: str
    cells: tuple[tuple[str, str], ...]


@dataclass(frozen=True)
class TransportResult:
    worker: str
    payload_sha256: str
    outcome: Literal["MISSING_SOURCE", "OBSERVED"]


class Worker(Protocol):
    isolation: Isolation

    def run(self, job: Job, *, timeout_seconds: int) -> TransportResult: ...


class Transport(Protocol):
    mode: str

    def fork(
        self, template: str, checkpoint: str
    ) -> AbstractContextManager[Worker]: ...


def _admit(info: Isolation, template: str, checkpoint: str, workers: set[str]) -> None:
    require(
        info.template == template
        and info.checkpoint == checkpoint
        and isinstance(info.worker, str)
        and info.worker
        and info.worker not in workers
        and info.worker != template,
        "Expected a new worker from the selected checkpoint",
    )
    require(
        info.ephemeral is True
        and info.egress_denied is True
        and info.box_denied is True
        and type(info.usable_grants) is int
        and info.usable_grants == 0,
        "Worker isolation unconfirmed",
    )
    workers.add(info.worker)


def rehearse(
    service: Releases, key: str, transport: Transport, template: str, checkpoint: str
) -> View:
    """Exercise serial fork, dispatch, persistence and cleanup without minting proof."""
    require(
        transport.mode == "MOCK" and template and checkpoint,
        "Only mocked transport is enabled",
    )
    view = service.current(key)
    require(view.scope_approved, "Approve complete file scope before dispatch")
    manifest = view.record.manifest
    workers = set()
    for case in ("missing", "bundle"):
        view = service.current(key)
        require(view.scope_approved, "Scope revoked during verification")
        with transport.fork(template, checkpoint) as worker:
            info = worker.isolation
            payload = view.record.archive
            if case == "missing":
                with ZipFile(BytesIO(payload)) as archive:
                    payload = archive.read(manifest.report.path)
            expected = (
                manifest.report.sha256 if case == "missing" else manifest.archive_sha256
            )
            require(digest(payload) == expected, "Unexpected transport bytes")
            job = Job(
                case,
                payload,
                expected,
                manifest.report.path,
                tuple((c.sheet, c.cell) for c in manifest.checks),
            )
            try:
                _admit(info, template, checkpoint, workers)
                result = worker.run(job, timeout_seconds=60)
                require(
                    result.worker == info.worker and result.payload_sha256 == expected,
                    "Worker or input mismatch",
                )
                require(
                    result.outcome
                    == ("MISSING_SOURCE" if case == "missing" else "OBSERVED"),
                    "Unexpected control result",
                )
            except (Blocked, OSError):
                service.ledger.append(view.record, "MOCK_FAILURE", {"case": case})
                raise
            service.ledger.append(
                view.record,
                "MOCK_OBSERVATION",
                {
                    "case": case,
                    "mode": "MOCK",
                    "isolation": asdict(info),
                    "result": asdict(result),
                },
            )
    return service.open(key)
