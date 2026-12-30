"""Synthetic negative controls only. No engine or Sprite runs here."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from fornivo.evidence import _case, _readback, historical
from fornivo.release import canonical, digest, prepare
from fornivo.scope import Blocked
from fornivo.snapshot import Snapshot
from tests.samples import REPORT_PATH, snapshot


class EvidenceTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        snapshot(self.folder)
        self.manifest = prepare(Snapshot(self.folder), "10", REPORT_PATH).manifest

    def store(self, name, data):
        content = canonical(data)
        (self.folder / name).write_bytes(content)
        return digest(content)

    def test_wrong_root_or_mock_receipt_is_rejected_even_with_matching_digest(self):
        for root, reason in [("19", "root"), ("10", "mode")]:
            index = {
                "folders.json": self.store("folders.json", {"folder": root}),
                "missing-receipt.json": self.store(
                    "missing-receipt.json", {"mode": "MOCK"}
                ),
            }
            pin = self.store("index.json", {"sha256": index})
            with self.assertRaisesRegex(Blocked, reason):
                historical(self.manifest, self.folder, pin, "bundle")

    def test_tampered_record_and_traversal_fail_closed(self):
        name = "bundle-receipt.json"
        index = {name: self.store(name, {"mode": "MOCK"})}
        self.store(name, {"mode": "changed"})
        with self.assertRaisesRegex(Blocked, "digest"):
            _case(self.folder, index, "bundle")
        with self.assertRaisesRegex(Blocked, "name"):
            _case(self.folder, index, "../bundle")

    def test_rejects_wrong_source_readback_and_generated_reports(self):
        check = self.manifest.checks[0]
        initial = {
            "refresh": False,
            "error": 0,
            "display": "20",
            "value": 20,
            "formula": check.formula,
            "worker": "mock-a",
        }
        result = dict(
            initial,
            refresh=True,
            worker="mock-b",
            value=30,
            display="30",
            linked_value=4,
        )
        observed = {
            "fresh_report_generated": False,
            "no_update": initial,
            "full_update_calculate_all": result,
            "status": "REFRESH_REQUIRED",
            "expected": 30,
        }
        with self.assertRaisesRegex(Blocked, "Recalculation"):
            _readback(check, observed, missing=False)
        result["linked_value"] = 3
        _readback(check, observed, missing=False)
        observed["fresh_report_generated"] = True
        with self.assertRaisesRegex(Blocked, "original"):
            _readback(check, observed, missing=False)
