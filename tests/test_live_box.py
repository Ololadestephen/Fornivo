"""Mocked connector tests only. No Fly network calls."""

import base64
import hashlib
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock

from fornivo.ledger import Ledger
from fornivo.live_box import inspect_live
from fornivo.scope import Blocked
from fornivo.workflow import state
from gate0.bundle import preserve
from gate0.fixture import REPORT, SOURCE, package


class PinnedControllerTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.ledger = Ledger(root / "test.sqlite")
        self.addCleanup(self.ledger.close)
        files = package(4)
        self.pins = {
            name: {
                "parent": str(1 + i),
                "id": str(3 + i),
                "version": "7",
                "size": len(data),
                "etag": "0",
                "sha1": hashlib.sha1(data, usedforsecurity=False).hexdigest(),
                "sha256": hashlib.sha256(data).hexdigest(),
            }
            for i, (name, data) in enumerate(files.items())
        }
        self.job = {
            "folder": "1",
            "inputs": "2",
            "report_path": REPORT,
            "pins": self.pins,
            "approved_zip": preserve(root / "pair.zip", files, 4),
        }
        self.box = Mock(statuses=[200])
        self.box.metadata.side_effect = lambda i, n, p: {
            k: v
            for k, v in self.pins[REPORT if i == "3" else SOURCE].items()
            if k != "sha256"
        }
        self.box.request.side_effect = lambda route, binary: {
            "/2.0/files/3/content?version=7": files[REPORT],
            "/2.0/files/4/content?version=7": files[SOURCE],
        }[route]

    def run_job(self):
        return inspect_live(self.box, self.job, self.ledger)

    def test_mocked_read_only_review_and_return(self):
        result = self.run_job()
        self.assertTrue(result["scope_approved"])
        self.assertEqual(result["currentness"], "CURRENT")
        self.assertEqual(
            hashlib.sha256(base64.b64decode(result["archive"])).hexdigest(),
            self.job["approved_zip"],
        )
        with self.assertRaises(Blocked):
            self.run_job()
        self.job["release"] = result["release"]
        self.assertEqual(self.run_job()["identity"], result["identity"])
        self.box.upload.assert_not_called()
        self.box.metadata.side_effect = None
        self.box.metadata.return_value = {"version": "8"}
        with self.assertRaises(Blocked):
            self.run_job()

    def test_mocked_wrong_digest_or_unapproved_input(self):
        self.pins[SOURCE]["sha256"] = "0" * 64
        with self.assertRaises(Blocked):
            self.run_job()
        self.pins[SOURCE]["parent"] = "5"
        with self.assertRaises(Blocked):
            self.run_job()
        self.assertFalse(self.ledger.ids())

    def test_mocked_drift_stays_revoked_after_restoring_original(self):
        result = self.run_job()
        key = result["release"]
        self.job["release"] = key
        metadata = self.box.metadata.side_effect
        self.box.metadata.side_effect = lambda i, n, p: {
            **metadata(i, n, p),
            "version": "8",
        }
        with self.assertRaises(Blocked):
            self.run_job()
        old = state(self.ledger.read(key))
        self.assertEqual(old.currentness, "OUTDATED")
        self.assertFalse(old.scope_approved)
        self.box.metadata.side_effect = metadata
        with self.assertRaisesRegex(Blocked, "Reapproval"):
            self.run_job()
        self.assertFalse(state(self.ledger.read(key)).scope_approved)
