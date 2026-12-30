"""Append-only private SQLite release history with optimistic concurrency."""

import json
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from fornivo.box import Pin
from fornivo.release import Candidate, Manifest, canonical, digest
from fornivo.scope import Blocked, Changed, require
from fornivo.xlsx import Check

SCHEMA = """
CREATE TABLE IF NOT EXISTS releases (
    id TEXT PRIMARY KEY, manifest BLOB NOT NULL, archive BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
    release TEXT NOT NULL REFERENCES releases(id), seq INTEGER NOT NULL,
    payload BLOB NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (release,seq)
);
"""


@dataclass(frozen=True)
class Record:
    id: str
    manifest: Manifest
    archive: bytes
    events: tuple[dict, ...]
    head: str


def _restore(data: bytes) -> Manifest:
    fields = json.loads(data)
    checks = tuple(Check(**check) for check in fields.pop("checks"))
    return Manifest(
        report=Pin(**fields.pop("report")),
        source=Pin(**fields.pop("source")),
        checks=checks,
        **fields,
    )


class Ledger:
    def __init__(self, path: Path):
        require(not path.is_symlink(), "Ledger symlink rejected")
        if not path.exists():
            path.touch(mode=0o600, exist_ok=False)
        require(
            path.is_file() and path.stat().st_nlink == 1,
            "Expected a private ledger file",
        )
        self.db = sqlite3.connect(path, timeout=5)
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.execute("PRAGMA synchronous=FULL")
        self.db.executescript(SCHEMA)
        for table in ("releases", "events"):
            for op in ("UPDATE", "DELETE"):
                self.db.execute(f"""CREATE TRIGGER IF NOT EXISTS prevent_{op}_{table}
                    BEFORE {op} ON {table} BEGIN SELECT RAISE(ABORT,'immutable history'); END""")

    def close(self) -> None:
        self.db.close()

    def ids(self) -> list[str]:
        return [
            row[0]
            for row in self.db.execute("SELECT id FROM releases ORDER BY rowid DESC")
        ]

    def manifests_for(self, path: str) -> Iterator[Manifest]:
        """Newest first. Avoid reading every archived workbook into memory."""
        for (raw,) in self.db.execute(
            "SELECT manifest FROM releases ORDER BY rowid DESC"
        ):
            manifest = _restore(raw)
            if manifest.report.path.casefold() == path.casefold():
                yield manifest

    def _append(
        self, key: str, seq: int, previous: str, kind: str, detail: dict
    ) -> None:
        body = canonical(
            {
                "release": key,
                "seq": seq,
                "previous": previous,
                "kind": kind,
                "at": datetime.now(UTC).isoformat(),
                "detail": detail,
            }
        )
        self.db.execute(
            "INSERT INTO events VALUES(?,?,?,?)", (key, seq, body, digest(body))
        )

    def create(self, candidate: Candidate) -> str:
        key = uuid4().hex
        manifest = candidate.manifest
        with self.db:
            self.db.execute(
                "INSERT INTO releases VALUES(?,?,?)",
                (key, canonical(asdict(manifest)), candidate.archive()),
            )
            self._append(key, 0, manifest.identity, "REVIEW", {})
        return key

    def read(self, key: str) -> Record:
        row = self.db.execute(
            "SELECT manifest,archive FROM releases WHERE id=?", (key,)
        ).fetchone()
        if row is None:
            raise Blocked("Unknown release")
        raw, archive = row
        manifest = _restore(raw)
        require(
            digest(archive) == manifest.archive_sha256
            and digest(raw) == manifest.identity,
            "Ledger package changed",
        )
        head = manifest.identity
        events = []
        for seq, payload, checksum in self.db.execute(
            "SELECT seq,payload,hash FROM events WHERE release=? ORDER BY seq", (key,)
        ):
            event = json.loads(payload)
            require(
                seq == len(events) == event["seq"]
                and event["release"] == key
                and event["previous"] == head
                and digest(payload) == checksum,
                "Broken release history",
            )
            events.append(event)
            head = checksum
        require(
            bool(events) and events[0]["kind"] == "REVIEW", "Missing release history"
        )
        return Record(key, manifest, archive, tuple(events), head)

    @contextmanager
    def pending(self, record: Record, kind: str, detail: dict) -> Iterator[None]:
        """Keep the release locked through publication. Roll back on failure."""
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            current = self.read(record.id)
            if current.head != record.head:
                raise Changed("Release changed. Reopen before continuing.")
            self._append(record.id, len(current.events), current.head, kind, detail)
            yield

    def append(self, record: Record, kind: str, detail: dict) -> Record:
        with self.pending(record, kind, detail):
            return self.read(record.id)
