"""Anonymous releases. The caller resends its own bytes at each step."""

import secrets
import sqlite3
import time
from collections.abc import Callable
from contextlib import closing
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath
from typing import TypedDict

from fornivo.delivery import table_documents, workbook_documents
from fornivo.readback import decide
from fornivo.release import Candidate, Readiness, canonical, digest
from fornivo.scope import portable, require
from fornivo.tables import DELIMITERS, MAX_TABLE, Table, inspect_table
from fornivo.uploads import NeedsSource, receive


class Entry(TypedDict):
    name: str
    size: int


Job = Candidate | Table
Worker = Callable[[str, str, bytes], dict[str, object]]
EXPIRED = "Approval expired or files changed. Review your files again."


def prepare(entries: list[Entry], body: bytes) -> Job | NeedsSource:
    require(
        isinstance(entries, list) and 1 <= len(entries) <= 2,
        "Choose one table, a workbook pair or a ZIP.",
    )
    for entry in entries:
        require(
            isinstance(entry, dict)
            and set(entry) == {"name", "size"}
            and type(entry["size"]) is int,
            "Invalid selection.",
        )
        portable(entry["name"])
        maximum = 2 * MAX_TABLE if entry["name"].lower().endswith(".zip") else MAX_TABLE
        require(0 < entry["size"] <= maximum, "Limit files to 2 MiB and ZIPs to 4 MiB.")
    name = entries[0]["name"]
    if len(entries) == 1 and PurePosixPath(name).suffix.lower() in DELIMITERS:
        require(entries[0]["size"] == len(body), "Incomplete table.")
        return Table(name, body, inspect_table(name, body))
    job = receive(entries, body)
    if isinstance(job, Candidate):
        require(
            max(len(job.report), len(job.source)) <= MAX_TABLE,
            "Each workbook must be at most 2 MiB.",
        )
        require(
            1 <= len(job.manifest.checks) <= 64,
            "Choose a report with 1–64 linked cells.",
        )
    return job


def describe(job: Job) -> dict[str, object]:
    if isinstance(job, Table):
        return {
            "files": [
                {
                    "name": job.name,
                    "size": len(job.data),
                    "sha256": job.summary["sha256"],
                }
            ],
            "table": job.summary,
            "archive": digest(job.archive()),
        }
    m = job.manifest
    return {
        "files": [
            {"name": p.path, "size": p.size, "sha256": p.sha256}
            for p in (m.report, m.source)
        ],
        "checks": [asdict(c) for c in m.checks],
        "archive": m.archive_sha256,
    }


def verify(job: Job, worker: Worker, bridge: str) -> dict[str, object]:
    if isinstance(job, Table):
        original = worker("missing", job.name, job.data)
        archive = job.archive()
        replay = worker("replay", job.name, archive)
        require(
            original == {"payload": digest(job.data), "table": job.summary}
            and replay == {"payload": digest(archive), "table": job.summary},
            "Table replay mismatch.",
        )
        return {
            "readiness": "STRUCTURE VERIFIED",
            "original": original,
            "replay": replay,
        }
    report = job.manifest.report.path
    missing = worker("missing", report, job.report)
    bundle = worker("replay", report, job.archive())
    return decide(job.manifest, missing, bundle, bridge)


class Tickets:
    """Only random capability hashes, scope digests, expiry and counters persist."""

    def __init__(self, path: Path, limit: int, deadline: int):
        self.path, self.limit, self.deadline = path, limit, deadline
        with closing(sqlite3.connect(path)) as db:
            db.executescript("""
            CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY, scope TEXT, stage TEXT, until INTEGER);
            CREATE TABLE IF NOT EXISTS usage(id INTEGER PRIMARY KEY, jobs INTEGER);
            INSERT OR IGNORE INTO usage VALUES(1,0);
            """)

    def remaining(self) -> int:
        """Read the shared counter without issuing a grant or reserving a run."""
        with closing(
            sqlite3.connect(self.path.resolve().as_uri() + "?mode=ro", uri=True)
        ) as db:
            (jobs,) = db.execute("SELECT jobs FROM usage WHERE id=1").fetchone()
        return max(0, self.limit - jobs)

    def issue(self, scope: str, stage: str) -> str:
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("DELETE FROM grants WHERE until<=?", (now,))
            if stage == "review":
                require(
                    now < self.deadline
                    and db.execute("SELECT jobs FROM usage").fetchone()[0] < self.limit,
                    "This pilot has reached its limit.",
                )
                require(
                    db.execute("SELECT count(*) FROM grants").fetchone()[0] < 256,
                    "Too many reviews. Try again later.",
                )
            db.execute(
                "INSERT INTO grants VALUES(?,?,?,?)",
                (digest(token.encode()), scope, stage, now + 900),
            )
        return token

    def box_grant(
        self, token: str, scope: str | None = None, *, consume: bool = False
    ) -> str:
        """A separate capability for one verified ZIP and the two exact sidecars."""
        key = digest(token.encode())
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT scope FROM grants WHERE id=? AND stage='box' AND until>?",
                (key, int(time.time())),
            ).fetchone()
            require(row is not None and (scope is None or scope == row[0]), EXPIRED)
            if consume:
                db.execute("DELETE FROM grants WHERE id=?", (key,))
            return key

    def claim(self, token: str, scope: str, *, run: bool) -> str:
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            key = digest(token.encode())
            row = db.execute(
                "SELECT stage FROM grants WHERE id=? AND scope=? AND until>?",
                (key, scope, int(time.time())),
            ).fetchone()
            require(
                row is not None and row[0] != "box" and (row[0] == "review") == run,
                EXPIRED,
            )
            if run:
                require(
                    time.time() < self.deadline
                    and db.execute(
                        "UPDATE usage SET jobs=jobs+1 WHERE jobs<?", (self.limit,)
                    ).rowcount
                    == 1,
                    "This pilot has reached its limit.",
                )
                db.execute("DELETE FROM grants WHERE id=?", (key,))
            return row[0]


class Pilot:
    def __init__(self, tickets: Tickets, worker: Worker, bridge: str):
        self.tickets, self.worker, self.bridge = tickets, worker, bridge

    def handle(
        self,
        action: str,
        entries: list[Entry],
        body: bytes,
        token: str = "",
        consent: str = "",
    ) -> dict[str, object] | bytes:
        require(
            time.time() < self.tickets.deadline or action == "download",
            "This pilot has ended.",
        )
        job = prepare(entries, body)
        if isinstance(job, NeedsSource):
            require(action == "review", EXPIRED)
            return {"missing": job.target}
        summary = describe(job)
        scope = digest(canonical(summary))
        if action == "review":
            return {"summary": summary, "ticket": self.tickets.issue(scope, "review")}
        if action == "verify":
            require(consent == "verify", "Approve the exact files first.")
            self.tickets.claim(token, scope, run=True)
            result = verify(job, self.worker, self.bridge)
            receipt = {
                "selection": summary,
                "result": result,
                "checked": datetime.now(UTC).isoformat(),
                "currentness": "UPLOADED SNAPSHOT ONLY",
            }
            delivery = (
                table_documents(summary["archive"], result, receipt["checked"])
                if isinstance(job, Table)
                else workbook_documents(job.manifest, result, receipt["checked"])
            )
            return {
                "receipt": receipt,
                "delivery": asdict(delivery),
                "ticket": self.tickets.issue(scope, result["readiness"]),
            }
        require(
            action == "download" and consent in ("export", "export-refresh"),
            "Approve whole-file export.",
        )
        status = self.tickets.claim(token, scope, run=False)
        require(
            status != Readiness.REFRESH_REQUIRED or consent == "export-refresh",
            "Acknowledge refresh before exporting.",
        )
        return job.archive()
