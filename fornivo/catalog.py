"""Build a minimal workspace view from independently pinned private evidence."""

import json
from contextlib import closing
from dataclasses import asdict, dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

from fornivo.audit import audit
from fornivo.box import fetch
from fornivo.evidence import historical
from fornivo.ledger import Ledger
from fornivo.release import Currentness, Manifest, digest, prepare, recheck
from fornivo.scope import Blocked, Changed, Missing, require
from fornivo.snapshot import Snapshot
from fornivo.sprites import write_once
from fornivo.workflow import Releases


@dataclass(frozen=True)
class Catalog:
    name: str
    run: Path
    origin: Path
    snapshot: Path
    history: Path
    history_sha256: str
    index_sha256: str
    ledger_sha256: str

    @classmethod
    def load(cls, path: Path) -> "Catalog":
        config = json.loads(path.read_bytes())
        for field in ("run", "origin", "history", "snapshot"):
            config[field] = Path(config[field])
        return cls(**config)

    def manifests(self) -> list[Manifest]:
        data = self.history.read_bytes()
        require(digest(data) == self.history_sha256, "Release history has changed.")
        with TemporaryDirectory() as scratch:
            db = Path(scratch) / "releases.sqlite"
            write_once(db, data)
            with closing(Ledger(db)) as ledger:
                records = [ledger.read(key) for key in ledger.ids()]
        require(len(records) == 2, "Expected both recorded input versions.")
        return [r.manifest for r in records]

    def results(self) -> dict[str, object]:
        evidence = audit(self.run, self.origin, self.index_sha256, self.ledger_sha256)
        checks = {c["case"]: c for c in evidence["controls"]}
        entries = [self.entry(m, checks) for m in self.manifests()]
        require(
            {e["case"] for e in entries} == {"rate3", "rate4"},
            "Unexpected release history.",
        )
        entries.sort(key=lambda e: e["number"], reverse=True)
        return {
            "name": self.name,
            "releases": entries,
            "checks": evidence["controls"],
            "workers": evidence["distinct_workers"],
            "profiles": evidence["profiles"],
            "engine": evidence["engine"],
            "index": self.index_sha256,
        }

    def entry(self, m: Manifest, checks: dict[str, dict]) -> dict[str, object]:
        (case,) = [
            k
            for k in ("rate3", "rate4")
            if checks[k]["payload_sha256"] == m.archive_sha256
        ]
        proof = historical(m, self.run, self.index_sha256, case)
        status, files = compare(self.snapshot, m)
        (check,) = m.checks
        return {
            "case": case,
            "id": m.identity,
            "archive": m.archive_sha256,
            "number": 2 if case == "rate4" else 1,
            "files": files,
            "currentness": status,
            "readiness": proof.readiness,
            "check": asdict(check),
            "initial": proof.initial,
            "recalculated": proof.recalculated,
            "recorded": proof.bundle["receipt"]["finished"],
            "receipt": checks[case]["receipt_sha256"],
        }

    def export(self, request: dict, directory: Path) -> Path:
        result = self.results()
        item = next(
            (v for v in result["releases"] if v["id"] == request.get("id")), None
        )
        require(
            item is not None and item["currentness"] == Currentness.CURRENT,
            "The snapshot no longer matches this release.",
        )
        validate_consent(item, request)
        reader = Snapshot(self.snapshot)
        candidate = prepare(reader, reader.root, item["files"][0]["path"])
        require(
            candidate.manifest.identity == item["id"],
            "Files changed. Review the release again.",
        )
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        with closing(Ledger(directory / "decisions.sqlite")) as ledger:
            workflow = Releases(ledger, Snapshot(self.snapshot))
            key = ledger.create(candidate)
            workflow.scope(key, item["id"], tuple(request["paths"]))
            shown = workflow.import_proof(
                key, self.run, self.index_sha256, item["case"]
            )
            workflow.approve_export(shown, accept_refresh=request["refresh"])
            target = directory / (key + ".zip")
            workflow.export(key, target)
            return target


def validate_consent(item: dict, request: dict) -> None:
    require(
        request.get("paths") == [p["path"] for p in item["files"]]
        and request.get("archive") == item["archive"]
        and request.get("receipt") == item["receipt"]
        and request.get("whole_files") is True
        and request.get("refresh") is True,
        "Approve the two complete files and acknowledge the refresh instructions.",
    )


def compare(folder: Path, m: Manifest) -> tuple[Currentness, list[dict]]:
    try:
        reader = Snapshot(folder)
        status = recheck(reader, m)
    except (Blocked, OSError):
        reader = None
        status = Currentness.UNKNOWN
    files = []
    for pin in (m.report, m.source):
        match = "Unknown"
        if reader is not None:
            try:
                actual, _ = fetch(reader, m.root, pin.path)
                match = "Matched" if actual == pin else "Changed"
            except Missing:
                match = "Missing"
            except Changed:
                match = "Changed"
            except (OSError, Blocked):
                match = "Unknown"
        files.append(
            {
                "path": pin.path,
                "sha256": pin.sha256,
                "bytes": pin.size,
                "version": digest(pin.version.encode())[:10],
                "match": match,
            }
        )
        if status == Currentness.CURRENT and match != "Matched":
            status = Currentness.UNKNOWN
    return status, files
