"""Offline review for a selected local Box snapshot."""

import argparse
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

from fornivo.ledger import Ledger
from fornivo.release import Currentness, Readiness
from fornivo.scope import Blocked, require
from fornivo.snapshot import Snapshot
from fornivo.workflow import Releases, View


def _summary(view: View) -> None:
    m = view.record.manifest
    print(f"Release {view.record.id}")
    print(f"Snapshot  {view.currentness}    Recipient  {view.readiness}")
    for pin in (m.report, m.source):
        print(
            f"  {pin.path}   version {pin.version}   {pin.size} bytes   SHA-256 {pin.sha256}"
        )
    for check in m.checks[:10]:
        print(
            f"{check.sheet}!{check.cell}  saved {check.saved}  uses {check.source_sheet}!{check.source_cell}"
        )
    if len(m.checks) > 10:
        print(f"{len(m.checks) - 10} more linked cells recorded in the manifest.")
    if view.proof:
        proof = view.proof
        print(f"Historical evidence from {proof['engine']}")
        print(
            f"Without refresh  {proof['initial']}    Recalculated  {proof['recalculated']}"
        )
    else:
        print("Recipient display and recalculation have not been verified.")
    print(f"ZIP SHA-256  {m.archive_sha256}")


def _review(service: Releases, args: argparse.Namespace) -> None:
    if args.history:
        for key in service.ledger.ids():
            view = service.open(key)
            print(
                key, view.record.manifest.report.path, view.currentness, view.readiness
            )
        return
    view = service.open(args.reopen) if args.reopen else service.review(args.report)
    _summary(view)
    key = view.record.id
    if view.currentness != Currentness.CURRENT:
        print("Export blocked. Review the current files as a new release.")
        return
    if not view.scope_approved:
        print(
            "The recipient would receive both entire workbooks, including data outside the linked cells."
        )
        if (
            input("Approve exactly these files for verification? [y/N] ")
            .strip()
            .lower()
            != "y"
        ):
            service.decline(key)
            print("No files approved.")
            return
        manifest = view.record.manifest
        view = service.scope(key, manifest.identity, manifest.paths)
    if args.evidence:
        view = service.import_proof(key, args.evidence, args.index_sha256, args.case)
        _summary(view)
    if not args.output:
        print("Saved privately. No ZIP exported.")
        return
    require(view.proof is not None, "Independent evidence required before export")
    needs_refresh = view.readiness == Readiness.REFRESH_REQUIRED
    if needs_refresh:
        print(
            "REFRESH REQUIRED. Extract the full ZIP, keep the folders together and refresh only trusted links."
        )
        print(
            "Opening the original report without refresh can show the earlier saved value."
        )
    response = input(
        "Approve this exact ZIP for export with the displayed conditions? [y/N] "
    )
    if response.strip().lower() != "y":
        service.decline(key)
        print("Export declined.")
        return
    service.approve_export(view, accept_refresh=needs_refresh)
    service.export(key, args.output)
    print(f"Exported {args.output}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Review one linked report against an offline Box snapshot."
    )
    parser.add_argument(
        "snapshot", type=Path, help="Selected folder with box.json and workbook copies"
    )
    choice = parser.add_mutually_exclusive_group(required=True)
    choice.add_argument("--report", help="Relative path to the report")
    choice.add_argument("--reopen", metavar="ID")
    choice.add_argument("--history", action="store_true")
    parser.add_argument(
        "--ledger", type=Path, default=Path(".evidence/releases.sqlite")
    )
    parser.add_argument(
        "--evidence", type=Path, help="Previously captured Gate 0 evidence directory"
    )
    parser.add_argument(
        "--index-sha256", help="Independently retained trusted index digest"
    )
    parser.add_argument("--case", help="Recorded bundle case to compare")
    parser.add_argument(
        "--output", type=Path, help="New ZIP filename for an evidenced release"
    )
    args = parser.parse_args(argv)
    proof = (args.evidence, args.index_sha256, args.case)
    if any(proof) and not all(proof):
        parser.error("Supply evidence, index SHA-256 and case together")
    if args.history and (args.output or args.evidence):
        parser.error("History only rechecks existing releases")
    try:
        reader = Snapshot(args.snapshot)
        require(
            args.ledger.suffix == ".sqlite" and not args.ledger.is_symlink(),
            "Choose a private .sqlite ledger",
        )
        args.ledger.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with closing(Ledger(args.ledger)) as ledger:
            _review(Releases(ledger, reader), args)
        return 0
    except (EOFError, KeyboardInterrupt):
        print("Cancelled. No further action taken.", file=sys.stderr)
    except Blocked as error:
        print(f"Blocked — {error}", file=sys.stderr)
    except FileExistsError:
        print("Destination exists. Choose a new ZIP filename.", file=sys.stderr)
    except (sqlite3.Error, OSError, ValueError, KeyError, TypeError):
        print(
            "Blocked — check the snapshot, evidence, ledger and file permissions.",
            file=sys.stderr,
        )
    return 1


if __name__ == "__main__":
    sys.exit(main())
