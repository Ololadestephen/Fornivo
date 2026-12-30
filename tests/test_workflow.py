import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from fornivo.ledger import Ledger
from fornivo.release import Currentness, Readiness
from fornivo.scope import Blocked, Changed
from fornivo.snapshot import Snapshot
from fornivo.workflow import Releases
from tests.samples import REPORT_PATH, snapshot


class WorkflowTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)
        snapshot(self.path)
        self.database = self.path / "history.sqlite"
        self.workflow = self.reopen()
        self.shown = self.workflow.review(REPORT_PATH)
        self.key = self.shown.record.id
        self.m = self.shown.record.manifest

    def reopen(self):
        ledger = Ledger(self.database)
        self.addCleanup(ledger.close)
        return Releases(ledger, Snapshot(self.path))

    def test_scope_and_export_are_separate(self):
        for paths, identity in [
            (self.m.paths[:1], self.m.identity),
            (self.m.paths, "bad"),
        ]:
            with self.assertRaises(Blocked):
                self.workflow.scope(self.key, identity, paths)
        approved = self.workflow.scope(self.key, self.m.identity, self.m.paths)
        self.assertTrue(approved.scope_approved)
        self.assertEqual(approved.readiness, Readiness.UNVERIFIED)
        with self.assertRaises(Blocked):
            self.workflow.approve_export(approved, accept_refresh=True)
        with self.assertRaises(Blocked):
            self.workflow.export(self.key, self.path / "test.zip")
        self.assertFalse((self.path / "test.zip").exists())
        self.assertFalse(self.workflow.decline(self.key).scope_approved)

    def test_reopen_rechecks_snapshot_and_retains_earlier_archive(self):
        self.workflow.scope(self.key, self.m.identity, self.m.paths)
        self.workflow.ledger.close()
        snapshot(self.path, 4)
        opened = self.reopen().open(self.key)
        self.assertEqual(opened.currentness, Currentness.OUTDATED)
        self.assertFalse(opened.scope_approved)
        self.assertEqual(opened.record.archive, self.shown.record.archive)
        self.assertEqual(opened.record.manifest, self.m)
        self.assertEqual(opened.readiness, Readiness.UNVERIFIED)

    def test_event_history_cannot_be_edited_or_appended_from_stale_view(self):
        ledger = self.workflow.ledger
        self.workflow.open(self.key)
        with self.assertRaises(Changed):
            ledger.append(self.shown.record, "DECLINED", {})
        for sql in ["DELETE FROM events", "UPDATE releases SET archive=x'00'"]:
            with self.assertRaises(sqlite3.IntegrityError), ledger.db:
                ledger.db.execute(sql)

    def test_evidence_requires_a_separate_trust_anchor(self):
        self.workflow.scope(self.key, self.m.identity, self.m.paths)
        (self.path / "index.json").write_bytes(b"{}")
        with self.assertRaisesRegex(Blocked, "digest"):
            self.workflow.import_proof(self.key, self.path, "0" * 64, "any")
        opened = self.workflow.open(self.key)
        self.assertEqual(opened.currentness, Currentness.CURRENT)
        self.assertEqual(opened.readiness, Readiness.BLOCKED)

    def test_export_lock_rejects_stale_consent_and_rolls_back_failed_writes(self):
        ledger = self.workflow.ledger
        view = self.workflow.scope(self.key, self.m.identity, self.m.paths)
        self.workflow.decline(self.key)
        event = {"archive": self.m.archive_sha256}
        with self.assertRaises(Changed), ledger.pending(view.record, "EXPORTED", event):
            self.fail("Stale consent reached publication")
        latest = ledger.read(self.key)
        with (
            self.assertRaises(FileExistsError),
            ledger.pending(latest, "EXPORTED", event),
        ):
            raise FileExistsError
        self.assertEqual(ledger.read(self.key), latest)
