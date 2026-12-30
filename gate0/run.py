"""Generate a private, append-only local Gate 0 observation set."""

import json
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4
from xml.etree import ElementTree
from zipfile import ZipFile

from gate0.engine import Observation, compile_bridge, observe
from gate0.fixture import REPORT, SOURCE, hashes, package, stage, write_once


@dataclass(frozen=True)
class LocalReceipt:
    engine: str
    time_utc: str
    status: str
    sha256: dict[str, str]
    saved: int
    no_update: Observation
    full_update_calculate_all: Observation | None
    expected: int | None
    source: int | None
    scope: str = "local synthetic only"
    cell: str = "Sheet1!A1"
    link_policy: str = (
        "NO_UPDATE on initial open, FULL_UPDATE only for exact generated local inputs"
    )
    macro_execution: str = "NEVER_EXECUTE"
    recipient_scope: str = (
        "Headless Calc formatted cell text under the recorded policy only"
    )
    artifact: str = "original synthetic workbook"
    release_approved: bool = False


def saved_value(data: bytes) -> int:
    with ZipFile(BytesIO(data)) as archive:
        sheet = ElementTree.fromstring(archive.read("xl/worksheets/sheet1.xml"))
        return int(sheet.findtext(".//{*}c[@r='A1']/{*}v"))


def require_pins(files: dict[str, bytes], pins: dict[str, str]) -> None:
    if hashes(files) != pins:
        raise ValueError("Unapproved file set or digest")


def check_readback(
    reading: Observation, expected: int, linked: int, *, refresh: bool
) -> None:
    if (
        reading.refresh != refresh
        or reading.error
        or reading.value != expected
        or reading.display != str(expected)
        or reading.linked_value != linked
    ):
        raise ValueError("Calc observation did not match the independent control")


def record(path: Path, data: dict[str, object]) -> str:
    payload = (
        json.dumps(data, indent=2, sort_keys=True, allow_nan=False) + "\n"
    ).encode()
    write_once(path, payload)
    return sha256(payload).hexdigest()


def run_case(
    classes: Path,
    destination: Path,
    engine: str,
    rate: int | None,
    expected: int | None,
    fresh: bool,
) -> LocalReceipt:
    files = package(rate, fresh=fresh)
    pins = hashes(files)
    destination.mkdir()
    stage(destination, files)
    files = {name: (destination / name).read_bytes() for name in pins}
    require_pins(files, pins)
    saved = saved_value(files[REPORT])
    initial = observe(classes, files, rate=rate, fresh=fresh, refresh=False)
    check_readback(initial, 30 if fresh else 20, 3 if fresh else 2, refresh=False)
    if saved != initial.value:
        raise ValueError("Unexpected initial display on synthetic input")
    result = None
    status = "BLOCKED_MISSING_SOURCE"
    if rate is not None and expected is not None:
        if saved_value(files[SOURCE]) != rate:
            raise ValueError("Unexpected synthetic source value")
        result = observe(classes, files, rate=rate, fresh=fresh, refresh=True)
        check_readback(result, expected, rate, refresh=True)
        status = (
            "REFRESH_REQUIRED" if initial.value != result.value else "FRESH_CONTROL"
        )
    require_pins({name: (destination / name).read_bytes() for name in files}, pins)
    return LocalReceipt(
        engine,
        datetime.now(UTC).isoformat(),
        status,
        pins,
        saved,
        initial,
        result,
        expected,
        rate,
    )


def main() -> None:
    root = Path(".evidence") / uuid4().hex
    root.mkdir(parents=True, mode=0o700)
    print("Local evidence", root, flush=True)
    digests = {}
    workers = set()
    baseline = hashes(package(None))[REPORT]
    with TemporaryDirectory() as temp:
        classes = Path(temp)
        engine = compile_bridge(classes)
        print(engine, flush=True)
        for name, rate, expected, fresh in [
            ("missing", None, None, False),
            ("rate3", 3, 30, False),
            ("rate4", 4, 40, False),
            ("fresh", 3, 30, True),
        ]:
            receipt = run_case(classes, root / name, engine, rate, expected, fresh)
            if not fresh and receipt.sha256[REPORT] != baseline:
                raise ValueError("The stale report must stay byte-identical")
            for reading in (receipt.no_update, receipt.full_update_calculate_all):
                if reading:
                    if reading.worker in workers:
                        raise ValueError("Local worker reused")
                    workers.add(reading.worker)
            digests[name] = record(root / name / "receipt.json", asdict(receipt))
            print(name, receipt.status, digests[name], flush=True)
    record(
        root / "index.json",
        {
            "local_workers": len(workers),
            "receipts": digests,
            "report_sha256": baseline,
            "sprite_workers": 0,
            "box_downloads": 0,
        },
    )


if __name__ == "__main__":
    main()
