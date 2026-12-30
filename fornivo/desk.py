"""One private local operator. Separate histories for direct uploads and Box accounts."""

import shutil
import sqlite3
from contextlib import closing
from dataclasses import asdict
from pathlib import Path
from threading import Thread
from zipfile import BadZipFile

from fornivo.box import BoxReader, Item, Page, box_id, children
from fornivo.box_oauth import Login
from fornivo.calculate import MAX_CELLS
from fornivo.delivery import workbook_documents
from fornivo.fresh import ReleaseFly, new_run, verify
from fornivo.ledger import Ledger, Record
from fornivo.release import Candidate, Currentness, canonical, digest, prepare
from fornivo.scope import Blocked, require
from fornivo.uploads import NeedsSource, Uploads, receive
from fornivo.workflow import ReleaseActions, Releases, View, state


class SelectedFolder:
    def __init__(self, reader: BoxReader, folder: str):
        self.reader = reader
        self.root = box_id(folder)

    def page(self, folder: str, cursor: str | None) -> Page:
        return self.reader.page(folder, cursor)

    def metadata(self, file_id: str) -> Item:
        return self.reader.metadata(file_id)

    def download(self, file_id: str, version: str, limit: int) -> bytes:
        return self.reader.download(file_id, version, limit)


def describe(view: View) -> dict[str, object]:
    r = view.record
    m = r.manifest
    delivery = None
    if (
        view.currentness == Currentness.CURRENT
        and view.scope_approved
        and view.proof
        and view.proof.get("manifest") == m.identity
        and "missing" in view.proof
    ):
        checked = next(
            event["at"] for event in reversed(r.events) if event["kind"] == "EVIDENCE"
        )
        delivery = asdict(workbook_documents(m, view.proof, checked))
    return {
        "delivery": delivery,
        "key": r.id,
        "identity": m.identity,
        "manifest": asdict(m),
        "current": view.currentness,
        "ready": view.readiness,
        "proof": view.proof,
        "proofDigest": digest(canonical(view.proof)),
        "scope": view.scope_approved,
        "at": r.events[0]["at"],
        "head": r.head,
    }


def save_review(ledger: Ledger, candidate: Candidate) -> dict[str, object]:
    require(
        len(candidate.manifest.checks) <= MAX_CELLS,
        "Too many linked formulas for one check",
    )
    key = ledger.create(candidate)
    record = ledger.append(
        ledger.read(key), "CHECK", {"currentness": Currentness.CURRENT}
    )
    return describe(state(record))


def history(ledger: Ledger) -> dict[str, list[dict]]:
    rows = []
    for key in ledger.ids():
        r = ledger.read(key)
        rows.append(
            {
                "key": key,
                "name": r.manifest.report.path,
                "version": r.manifest.source.version,
                "at": r.events[0]["at"],
                "ready": state(r).readiness,
            }
        )
    return {"rows": rows}


def download_archive(service: ReleaseActions, record: Record, data: dict) -> bytes:
    shown = state(record)
    require(
        shown.proof is not None
        and data["proof"] == digest(canonical(shown.proof))
        and data["archive"] == record.manifest.archive_sha256,
        "Review the latest verification.",
    )
    approved = service.approve_export(shown, accept_refresh=data["refresh"])
    require(approved.export_approved, "Export was not approved.")
    with service.ledger.pending(
        approved.record, "EXPORTED", {"archive": record.manifest.archive_sha256}
    ):
        return approved.record.archive


class Task:
    def __init__(self, fly: ReleaseFly, db: Path, record: Record):
        self.fly = fly
        self.db = db
        self.record = record
        self.error = ""
        self.thread = Thread(target=self.work, daemon=False)

    def work(self) -> None:
        with closing(Ledger(self.db)) as ledger:
            try:
                result = verify(self.fly, self.record)
                ledger.append(self.record, "EVIDENCE", result)
            except (
                OSError,
                ValueError,
                TypeError,
                AttributeError,
                KeyError,
                IndexError,
                sqlite3.Error,
                BadZipFile,
                RuntimeError,
                ArithmeticError,
            ) as exc:
                # Never send provider response bodies, URLs or tracebacks to the browser.
                self.error = (
                    str(exc)
                    if isinstance(exc, Blocked)
                    else "Verification stopped. Check the private run journal."
                )
                ledger.append(
                    self.record,
                    "FAILED",
                    {"run": self.fly.folder.name, "reason": self.error},
                )

    def progress(self) -> str:
        for marker, label in (
            ("replay-receipt", "Saving evidence and removing temporary Sprites"),
            ("replay-intent", "Reopening and recalculating the exact ZIP"),
            ("missing-intent", "Testing the report without its source"),
            ("template-created", "Installing Calc and checking network isolation"),
        ):
            if (self.fly.folder / (marker + ".json")).exists():
                return label
        return "Checking credits and available Sprite slots"


class Desk:
    def __init__(self, root: Path, login: Login, cli: Path | None):
        self.root = root
        self.login = login
        self.cli = cli
        self.owner = None
        self.reader: BoxReader | None = None
        self.task: Task | None = None
        self.fixture: ReleaseFly | None = None

    def connect(self, browser: str, query: str) -> None:
        require(self.reader is None, "Already connected")
        require(
            not self.status()["busy"] and self.owner in (None, browser),
            "Workspace in use.",
        )
        box = self.login.complete(browser, query)
        self.task = None
        self.attach(browser, box, box.account)

    def attach(self, browser: str, reader: BoxReader, account: str) -> None:
        self.owner = browser
        self.reader = reader
        self.use_storage("box:" + box_id(account))

    def use_storage(self, partition: str) -> None:
        self.directory = self.root / digest(partition.encode())
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.db = self.directory / "history.sqlite"

    def status(self) -> dict[str, object]:
        busy = self.task and self.task.thread.is_alive()
        return {
            "connected": self.reader is not None,
            "configured": self.login.configured,
            "callback": self.login.callback,
            "folder": self.reader.root if self.reader else None,
            "canRun": bool(self.cli and self.task is None),
            "fixture": self.fixture is not None,
            "busy": self.task.progress() if busy else None,
            "last": self.task.record.id if self.task else None,
            "failure": self.task.error if self.task else None,
        }

    def review_upload(
        self, browser: str, entries: list[dict], body: bytes
    ) -> dict[str, object]:
        require(
            browser and self.owner in (None, browser) and self.reader is None,
            "Switch to the upload workspace first.",
        )
        require(not self.status()["busy"], "Verification in progress")
        result = receive(entries, body)
        if isinstance(result, NeedsSource):
            return {"missing": asdict(result)}
        self.use_storage("upload:" + browser)
        with closing(Ledger(self.db)) as ledger:
            return save_review(ledger, result)

    def authorize(self, browser: str, data: dict) -> dict[str, str]:
        require(self.reader is None, "Disconnect first.")
        if "client" in data:
            require(
                not self.login.configured
                and all(
                    isinstance(data[k], str) and data[k].isalnum() and data[k].isascii()
                    for k in ("client", "secret")
                ),
                "Check the Box app credentials.",
            )
            self.login = Login(data["client"], data["secret"], self.login.callback)
        return {"url": self.login.start(browser)}

    def action(self, browser: str, data: dict) -> dict | bytes:
        op = data["action"]
        require(self.owner in (None, browser), "Workspace in use by another browser.")
        if op == "status":
            return self.status()
        require(not self.status()["busy"], "Verification in progress")
        if op == "login":
            return self.authorize(browser, data)
        if self.reader is None:
            require(
                op in ("history", "verify", "download", "open"), "Choose files first."
            )
            self.use_storage("upload:" + browser)
        if op == "disconnect":
            self.reader = self.owner = self.task = None
            self.login.pending = None
            self.fixture = None
            return self.status()
        if op == "browse":
            folder = box_id(data["folder"])
            items = children(self.reader, folder)
            return {
                "items": [
                    {"name": x.name, "type": x.kind, "id": x.id, "version": x.version}
                    for x in items.values()
                    if x.kind == "folder"
                    or (x.kind == "file" and x.name.lower().endswith(".xlsx"))
                ]
            }
        with closing(Ledger(self.db)) as ledger:
            result = self.release(ledger, data)
            if op == "verify":
                self.owner = browser
            return result

    def release(self, ledger: Ledger, data: dict) -> dict | bytes:
        op = data["action"]
        if op == "history":
            return history(ledger)
        if op == "review":
            require(self.reader is not None, "Connect Box first.")
            reader = SelectedFolder(self.reader, data["folder"])
            require("/" not in data["name"], "Choose one workbook")
            candidate = prepare(reader, reader.root, data["name"])
            m = candidate.manifest
            require(
                m.report.id == data["id"] and m.report.version == data["version"],
                "The selected report changed. Browse again.",
            )
            return save_review(ledger, candidate)
        record = ledger.read(data["key"])
        service = (
            Releases(ledger, SelectedFolder(self.reader, record.manifest.root))
            if self.reader
            else Uploads(ledger)
        )
        if op == "open":
            return describe(service.open(record.id))
        require(
            data["head"] == record.head
            and data["identity"] == record.manifest.identity
            and data["whole"] is True
            and tuple(data["paths"]) == record.manifest.paths,
            "Review both pinned workbooks again.",
        )
        if op == "verify":
            return self.start(service, record, data)
        if op == "download":
            return download_archive(service, record, data)
        raise Blocked("Unknown workspace action")

    def start(
        self, service: ReleaseActions, record: Record, data: dict
    ) -> dict[str, object]:
        require(
            self.cli and self.cli.is_file() and self.task is None,
            "Enable one run at startup with a signed-in flyctl.",
        )
        require(
            data["cleanup"] is True and data["budget"] == 50,
            "Approve the budget and cleanup",
        )
        view = service.scope(record.id, data["identity"], tuple(data["paths"]))
        fly = self.fixture or new_run(self.cli, self.directory, approved=True)
        record = service.ledger.append(
            view.record, "VERIFYING", {"run": fly.folder.name}
        )
        self.cli = None
        self.task = Task(fly, self.db, record)
        self.task.thread.start()
        return self.status()


def find_cli() -> Path | None:
    path = Path(".tools/flyctl")
    if path.is_file():
        return path.resolve()
    found = shutil.which("flyctl")
    return Path(found) if found else None
