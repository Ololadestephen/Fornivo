"""Check private M2 evidence offline. Never invoke Fly or touch the archived ledger."""

import argparse
import json
import shutil
import sqlite3
from pathlib import Path
from tempfile import TemporaryDirectory

from fornivo.acceptance import verify_controls, verify_ledger
from fornivo.release import digest
from fornivo.scope import require
from fornivo.sprites import CASES, Records


def checked_index(folder: Path, pin: str) -> dict:
    path = folder / "index.json"
    require(
        not path.is_symlink() and digest(path.read_bytes()) == pin,
        "Wrong receipt index",
    )
    index = json.loads(path.read_bytes())
    for name, expected in index["sha256"].items():
        item = folder / name
        require(
            Path(name).name == name
            and not item.is_symlink()
            and item.is_file()
            and digest(item.read_bytes()) == expected,
            "Changed evidence",
        )
    return index


def audit(folder: Path, origin: Path, pin: str, ledger_pin: str) -> dict:
    index = checked_index(folder, pin)
    require(
        digest((folder / "private.sqlite").read_bytes()) == ledger_pin,
        "Wrong ledger pin",
    )
    with TemporaryDirectory() as temp:
        scratch = Path(temp) / folder.name
        scratch.mkdir()
        for name in (*index["sha256"], "index.json", "ingested.json", "private.sqlite"):
            source = folder / name
            require(
                source.is_file() and not source.is_symlink(), "Invalid evidence path"
            )
            shutil.copyfile(source, scratch / name)
        # This read-only path needs the record reader and resource names only.
        records = Records(scratch)
        observed = verify_controls(records, origin)
        require(
            all(index[k] == v for k, v in observed.items()), "Control summary mismatch"
        )
        verified = verify_ledger(records, pin)
        require(
            verified["manifest"] == records.read("review")["identity"],
            "Different manifest",
        )
    for role in (*CASES, "template", "controller"):
        created = json.loads((folder / (role + "-created.json")).read_bytes())
        deleted = json.loads((folder / (role + "-cleanup.json")).read_bytes())
        require(created["id"] == deleted["deleted"], "Cleanup identity mismatch")
    return {
        "scope": "Historical synthetic verification, no live lookup",
        "engine": verified["engine"],
        "currentness_at_check": verified["currentness"],
        "recipient": verified["readiness"],
        "export_approved": verified["export_approved"],
        **observed,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("origin", type=Path, help="Original Gate 0 directory")
    parser.add_argument("--index-sha256", required=True)
    parser.add_argument("--ledger-sha256", required=True)
    args = parser.parse_args()
    try:
        result = audit(args.folder, args.origin, args.index_sha256, args.ledger_sha256)
    except (
        ValueError,
        TypeError,
        KeyError,
        AttributeError,
        OSError,
        sqlite3.Error,
    ) as exc:
        raise SystemExit("Blocked — incomplete or mismatched private evidence") from exc
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
