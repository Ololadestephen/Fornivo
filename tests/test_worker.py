import unittest
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

from gate0.bundle import preserve
from gate0.fixture import REPORT, SOURCE, package, write_once
from gate0.worker import load_case


class WorkerInputsTest(unittest.TestCase):
    def test_offline_replay_rejects_current_bundle(self):
        with TemporaryDirectory() as td:
            old, new = Path(td) / "old.zip", Path(td) / "new.zip"
            digest = preserve(old, package(3), 3)
            changed = preserve(new, package(4), 4)
            self.assertEqual(load_case("replay", old, digest), package(3))
            for pin in (digest, changed):
                with self.assertRaises(ValueError):
                    load_case("replay", new, pin)

    def test_control_input_boundaries(self):
        with TemporaryDirectory() as td:
            original = package(3)
            for case, name in [("missing", REPORT), ("fresh", SOURCE)]:
                path = Path(td) / case
                write_once(path, original[name])
                digest = sha256(original[name]).hexdigest()
                self.assertEqual(
                    load_case(case, path, digest),
                    package(None) if case == "missing" else package(3, fresh=True),
                )
                with self.assertRaises(ValueError):
                    load_case(case, path, "0" * 64)
