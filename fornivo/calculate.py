"""Worker entry point. Only called on a denied-egress fork or generated test data."""

import json
import os
import subprocess
import sys
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import unquote
from uuid import uuid4
from zipfile import ZipFile

from fornivo.opc import MAX_FILE
from fornivo.release import digest
from fornivo.scope import require, workbook_path
from fornivo.xlsx import Check, inspect
from gate0.engine import CALC, _configure_refresh, _probe
from gate0.fixture import write_once

MAX_CELLS = 64


def coordinates(address: str) -> tuple[str, str]:
    letters = address.rstrip("0123456789")
    column = 0
    for letter in letters:
        column = column * 26 + ord(letter) - 64
    return str(column - 1), str(int(address[len(letters) :]) - 1)


def observe(
    classes: Path, files: dict[str, bytes], checks: tuple[Check, ...], refresh: bool
) -> dict:
    report = next(iter(files))
    selection = [report]
    for check in checks:
        selection.extend(
            (
                check.sheet,
                *coordinates(check.cell),
                check.source_sheet,
                *coordinates(check.source_cell),
            )
        )
    with TemporaryDirectory() as temp:
        root = Path(temp).resolve()
        inputs, profile = root / "inputs", root / "profile"
        for name, value in files.items():
            path = inputs / workbook_path(name)
            path.parent.mkdir(parents=True, exist_ok=True)
            write_once(path, value)
        if refresh:
            require(len(files) == 2, "Required source is absent")
            _configure_refresh(profile, inputs)
        worker = uuid4().hex
        pid, raw, _ = _probe(
            classes.resolve(), inputs, profile, worker, refresh, tuple(selection)
        )
        require(
            all((inputs / n).read_bytes() == v for n, v in files.items()),
            "Workbook modified",
        )
        cells = []
        for line in raw.splitlines():
            linked, kind, error, value, display, formula = line.split("\t")
            require(
                kind == "3" and error == "0" and display.strip(),
                "Formula readback failed",
            )
            prefix = "='" + unquote(inputs.as_uri()) + "/"
            formula = unquote(formula)
            require(formula.startswith(prefix), "Unapproved link target")
            cells.append(
                {
                    "linked": None if linked == "null" else float(linked),
                    "value": float(value),
                    "display": display,
                    "formula": "='" + formula[len(prefix) :],
                    "error": int(error),
                }
            )
        require(len(cells) == len(checks), "Missing observations")
        return {"profile": worker, "pid": pid, "cells": cells}


def run(classes: Path, report: str, payload: bytes, missing: bool) -> dict:
    workbook_path(report)
    if missing:
        files = {report: payload}
    else:
        with ZipFile(BytesIO(payload)) as z:
            entries = z.infolist()
            require(
                len(entries) == 2
                and entries[0].filename == report
                and all(
                    e.compress_type == 0 and e.file_size <= MAX_FILE for e in entries
                ),
                "Invalid package",
            )
            files = {workbook_path(e.filename): z.read(e) for e in entries}
    book = inspect(files[report])
    require(book.target and 0 < len(book.checks) <= MAX_CELLS, "Unsupported report")
    source = str(Path(report).parent / book.target)
    require(
        list(files) == ([report] if missing else [report, source]),
        "Source path mismatch",
    )
    if not missing:
        inspect(files[source], source=True)
    engine = subprocess.check_output([CALC, "--version"], text=True, timeout=10).strip()
    initial = observe(classes, files, book.checks, False)
    updated = None if missing else observe(classes, files, book.checks, True)
    return {
        "payload": digest(payload),
        "engine": engine,
        "bridge": digest((classes / "CalcProbe.class").read_bytes()),
        "macro_execution": "NEVER_EXECUTE",
        "initial": initial,
        "full_update_calculate_all": updated,
        "status": "BLOCKED_MISSING_SOURCE" if missing else "CALCULATED",
    }


if __name__ == "__main__":
    with TemporaryDirectory() as home:
        os.environ["HOME"] = home
        data = sys.stdin.buffer.read(MAX_FILE * 2 + 4096)
        require(digest(data) == sys.argv[3], "Incomplete transfer")
        print(
            json.dumps(
                run(Path.cwd(), sys.argv[2], data, sys.argv[1] == "missing"),
                allow_nan=False,
            )
        )
