import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

from gate0.engine import Observation, observe
from gate0.fixture import REPORT, SOURCE, hashes, package
from gate0.run import check_readback, record, require_pins, saved_value


class ControlTest(unittest.TestCase):
    def test_wrong_source_and_tampered_digest(self):
        pins = hashes(package(3))
        require_pins(package(3), pins)
        for files in [package(4), package(None), {**package(3), SOURCE: b"corrupt"}]:
            with self.subTest(keys=list(files)), self.assertRaises(ValueError):
                require_pins(files, pins)
        with self.assertRaises(ValueError):
            require_pins(package(3), {**pins, REPORT: "0" * 64})

    def test_only_generated_files_reach_the_engine(self):
        for files in [
            package(4),
            {**package(3), "../Rates.xlsx": b""},
            {**package(3), REPORT: b"https://example.invalid/remote.xlsx"},
        ]:
            with self.assertRaisesRegex(ValueError, "exact generated"):
                observe(Path(), files, rate=3, fresh=False, refresh=True)

    def test_missing_never_refreshes(self):
        self.assertEqual(saved_value(package(None)[REPORT]), 20)
        with self.assertRaisesRegex(ValueError, "without the source"):
            observe(Path(), package(None), rate=None, fresh=False, refresh=True)

    def test_reject_stale_error_and_mismatched_result(self):
        reading = Observation("test", 1, True, 3, "formula", 30, "30", 0, 10, 0)
        check_readback(reading, 30, 3, refresh=True)
        for invalid in [
            replace(reading, refresh=False),
            replace(reading, error=1),
            replace(reading, value=20, display="20"),
            replace(reading, linked_value=2),
            replace(reading, display="#REF!"),
        ]:
            with self.assertRaises(ValueError):
                check_readback(invalid, 30, 3, refresh=True)
        with self.assertRaises(ValueError):
            check_readback(reading, 40, 3, refresh=True)

    def test_receipt_cannot_be_overwritten(self):
        with TemporaryDirectory() as temp:
            path = Path(temp) / "receipt.json"
            record(path, {"saved": 20})
            before = path.read_bytes()
            with self.assertRaises(FileExistsError):
                record(path, {"saved": 40})
            self.assertEqual(path.read_bytes(), before)
