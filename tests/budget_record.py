"""Record synthetic Calc samples locally. Run python3 -m tests.budget_record [--matched]."""

import argparse
import json
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from fornivo.budget_sample import budget
from fornivo.calculate import run
from fornivo.delivery import workbook_documents
from fornivo.pilot import describe, verify
from fornivo.release import digest
from fornivo.uploads import resolve
from gate0.engine import compile_bridge
from gate0.fixture import package


def matched_quote():
    return resolve(package(3, fresh=True), packed=True)


def record(*, matched=False):
    job = matched_quote() if matched else budget()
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
    parser = argparse.ArgumentParser()
    parser.add_argument("--matched", action="store_true")
    args = parser.parse_args()
    if args.matched:
        proof = record(matched=True)
        print(
            workbook_documents(
                matched_quote().manifest, proof["result"], proof["checked"]
            ).receipt,
            end="",
        )
    else:
        print(json.dumps(public_copy(record()), indent=2))
