"""Run a single approved synthetic case on an offline Gate 0 fork."""

import argparse
import json
import subprocess
from dataclasses import asdict
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path

from gate0.bundle import open_pinned
from gate0.engine import CALC, observe
from gate0.fixture import REPORT, SOURCE, hashes, package
from gate0.run import check_readback, saved_value

CASES = {
    "missing": (None, None),
    "rate3": (3, 30),
    "rate4": (4, 40),
    "replay": (3, 30),
    "fresh": (3, 30),
}


def load_case(case: str, payload: Path, digest: str) -> dict[str, bytes]:
    rate, _ = CASES[case]
    if case in ("rate3", "rate4", "replay"):
        return open_pinned(payload, digest, rate)
    data = payload.read_bytes()
    files = (
        {REPORT: data}
        if case == "missing"
        else {**package(3, fresh=True), SOURCE: data}
    )
    if sha256(data).hexdigest() != digest or files != package(
        rate, fresh=case == "fresh"
    ):
        raise ValueError("Unexpected synthetic control bytes")
    return files


def verify(case: str, payload: Path, digest: str, classes: Path) -> dict[str, object]:
    rate, expected = CASES[case]
    fresh = case == "fresh"
    files = load_case(case, payload, digest)
    version = subprocess.check_output(
        [CALC, "--version"], text=True, timeout=10
    ).strip()
    trigger = saved_value(files[REPORT])
    initial = observe(classes, files, rate=rate, fresh=fresh, refresh=False)
    check_readback(initial, 30 if fresh else 20, 3 if fresh else 2, refresh=False)
    if initial.value != trigger:
        raise ValueError("Saved and initial control values differ")
    refreshed = None
    status = "BLOCKED_MISSING_SOURCE"
    if expected is not None:
        if saved_value(files[SOURCE]) != rate:
            raise ValueError("Incorrect source value")
        refreshed = observe(classes, files, rate=rate, fresh=fresh, refresh=True)
        check_readback(refreshed, expected, rate, refresh=True)
        if initial.worker == refreshed.worker:
            raise ValueError("Profile reused")
        status = "FRESH_CONTROL" if fresh else "REFRESH_REQUIRED"
    if load_case(case, payload, digest) != files:
        raise ValueError("Input changed during check")
    return {
        "case": case,
        "time_utc": datetime.now(UTC).isoformat(),
        "engine": version,
        "cell": "Sheet1!A1",
        "saved": trigger,
        "no_update": asdict(initial),
        "full_update_calculate_all": asdict(refreshed) if refreshed else None,
        "status": status,
        "expected": expected,
        "sha256": hashes(files),
        "payload_sha256": digest,
        "macro_execution": "NEVER_EXECUTE",
        "cell_type": "FORMULA",
        "bridge_sha256": sha256((classes / "CalcProbe.class").read_bytes()).hexdigest(),
        "fresh_report_generated": fresh,
        "release_ready": False,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("case", choices=CASES)
    parser.add_argument("digest")
    args = parser.parse_args()
    print(
        json.dumps(
            verify(
                args.case, Path("payload"), args.digest, Path("/home/sprite/fornivo")
            ),
            allow_nan=False,
        )
    )
