"""Synthetic negative controls for the local verifier. No Fly or engine access."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock

from fornivo.release import digest
from fornivo.scope import Blocked
from fornivo.verification import inputs, run_worker, validate
from gate0.bundle import preserve
from gate0.fixture import REPORT, SOURCE, hashes, package


class VerificationBoundary(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.broker = Mock(folder=self.folder)
        self.proof = {"scope_approved": True, "manifest": {}}
        self.broker.read.return_value = self.proof
        for rate in (3, 4):
            files = package(rate)
            h = preserve(self.folder / f"rate{rate}.zip", files, rate)
            meta = {
                "zip_sha256": h,
                "files": {
                    name: {"sha256": digest(data)} for name, data in files.items()
                },
            }
            (self.folder / f"rate{rate}.json").write_text(json.dumps(meta))
            self.proof["manifest"]["archive_sha256"] = h

    def get(self, case):
        return inputs(self.broker, self.folder, case)[0]

    def test_scoped_payloads(self):
        self.assertEqual(self.get("missing"), package(None)[REPORT])
        self.assertEqual(self.get("fresh"), package(3)[SOURCE])
        self.assertEqual(self.get("rate3"), self.get("replay"))
        self.assertNotEqual(self.get("rate3"), self.get("rate4"))
        self.proof["scope_approved"] = False
        with self.assertRaises(Blocked):
            self.get("missing")

    def test_no_retry_or_tampered_replay(self):
        (self.folder / "rate3.zip").write_bytes(self.get("rate4"))
        with self.assertRaises(Blocked):
            self.get("replay")
        (self.folder / "missing-receipt.json").touch()
        with self.assertRaises(Blocked):
            run_worker(self.broker, self.folder, "missing")
        self.broker.execute.assert_not_called()

    def test_mock_engine_output_cannot_pass_with_wrong_source_or_profile(self):
        data = self.get("rate4")
        initial = {
            "worker": "mockA",
            "pid": 1,
            "refresh": False,
            "linked_value": 2,
            "formula": "mock",
            "value": 20,
            "display": "20",
            "error": 0,
            "elapsed_ms": 1,
            "macos_task_policy_warnings": 0,
        }
        refreshed = {
            **initial,
            "refresh": True,
            "linked_value": 4,
            "value": 40,
            "display": "40",
        }
        result = {
            "case": "rate4",
            "payload_sha256": digest(data),
            "sha256": hashes(package(4)),
            "saved": 20,
            "fresh_report_generated": False,
            "cell_type": "FORMULA",
            "cell": "Sheet1!A1",
            "bridge_sha256": "mock",
            "macro_execution": "NEVER_EXECUTE",
            "engine": "LibreOffice mock",
            "release_ready": False,
            "no_update": initial,
            "full_update_calculate_all": refreshed,
            "expected": 40,
            "status": "REFRESH_REQUIRED",
        }
        with self.assertRaisesRegex(Blocked, "outcome"):
            validate("rate4", result, data, "mock")
        refreshed.update(worker="mockB", linked_value=3)
        with self.assertRaisesRegex(ValueError, "observation"):
            validate("rate4", result, data, "mock")
