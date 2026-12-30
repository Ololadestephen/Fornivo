import unittest
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from gate0.bundle import open_pinned, preserve
from gate0.fixture import REPORT, SOURCE, package


class BundleTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.original = self.root / "rate3.zip"

    def test_earlier_bytes_survive_rate_change(self):
        digest = preserve(self.original, package(3), 3)
        with ZipFile(self.original) as archive:
            self.assertEqual(archive.namelist(), [REPORT, SOURCE])
        with self.assertRaises(FileExistsError):
            preserve(self.original, package(4), 4)
        second = self.root / "rate4.zip"
        current = preserve(second, package(4), 4)
        self.assertNotEqual(current, digest)
        self.assertEqual(open_pinned(self.original, digest, 3), package(3))
        self.assertEqual(open_pinned(second, current, 4), package(4))
        with self.assertRaises(ValueError):
            open_pinned(second, digest, 3)

    def test_reject_wrong_inputs_before_writing(self):
        for files in (
            package(None),
            package(4),
            package(3, fresh=True),
            {**package(3), "private": b""},
        ):
            with self.assertRaises(ValueError):
                preserve(self.original, files, 3)
        self.assertFalse(self.original.exists())

    def test_reject_changed_archive_even_with_replaced_digest(self):
        original = preserve(self.original, package(3), 3)
        with self.original.open("ab") as out:
            out.write(b"x")
        changed = sha256(self.original.read_bytes()).hexdigest()
        for digest in (original, changed):
            with self.assertRaises(ValueError):
                open_pinned(self.original, digest, 3)
