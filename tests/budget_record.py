"""Run with python3 -m tests.budget_record. Generated sample only, no provider access."""

import json
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from fornivo.budget_sample import budget
from fornivo.calculate import run
from fornivo.pilot import describe, verify
from fornivo.release import digest
from gate0.engine import compile_bridge


def record():
    job = budget()
    with TemporaryDirectory() as directory:
        classes = Path(directory)
        compile_bridge(classes)
        bridge = digest((classes / "CalcProbe.class").read_bytes())

        def local(role, report, payload):
            return run(classes, report, payload, role == "missing")

        result = verify(job, local, bridge)
    return {
        "selection": describe(job),
        "result": result,
        "checked": datetime.now(UTC).isoformat(),
        "currentness": "SYNTHETIC SNAPSHOT ONLY",
    }


def public_copy(receipt):
    # Exclude process identifiers, local bridge metadata and random profile names.
    r = receipt["result"]

    def cells(run):
        return {"cells": run["cells"]}

    return {
        "origin": "Synthetic department budget, local LibreOffice Calc",
        "checked": receipt["checked"],
        "selection": receipt["selection"],
        "result": {
            "engine": r["engine"],
            "readiness": r["readiness"],
            "missing": {
                "status": r["missing"]["status"],
                "initial": cells(r["missing"]["initial"]),
            },
            "bundle": {
                key: cells(r["bundle"][key])
                for key in ("initial", "full_update_calculate_all")
            },
        },
    }


if __name__ == "__main__":
    print(json.dumps(public_copy(record()), indent=2))
