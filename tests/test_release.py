import unittest
from dataclasses import replace
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile

from fornivo.box import Item, Page
from fornivo.release import Currentness, prepare, recheck
from fornivo.scope import Ambiguous, Blocked, Changed, Missing
from fornivo.snapshot import Snapshot
from tests.samples import REPORT_PATH, SOURCE_PATH, sample, snapshot


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        snapshot(self.folder)
        self.box = Snapshot(self.folder)

    def plan(self):
        return prepare(self.box, "10", REPORT_PATH)

    def test_deterministic_exact_archive_and_pinned_reads(self):
        with patch.object(self.box, "download", wraps=self.box.download) as calls:
            first = self.plan()
            self.assertEqual(
                [c.args[:2] for c in calls.call_args_list], [("20", "1"), ("21", "3")]
            )
        self.assertEqual(first.manifest.checks[0].source_value, "3")
        self.assertEqual(first.archive(), self.plan().archive())
        self.assertEqual(first.manifest.identity, self.plan().manifest.identity)
        with ZipFile(BytesIO(first.archive())) as z:
            self.assertEqual({n: z.read(n) for n in z.namelist()}, sample())
        self.assertEqual((self.folder / REPORT_PATH).read_bytes(), first.report)
        with self.assertRaises(Blocked):
            replace(first, source=b"altered").archive()

    def test_case_collision_even_on_later_page(self):
        page = self.box.page

        def split(folder, cursor):
            if folder != "12":
                return page(folder, cursor)
            if cursor is None:
                return Page(page("12", None).items, "again")
            return Page((Item("999", "12", "scale.xlsx", "file"),))

        with (
            patch.object(self.box, "page", side_effect=split),
            self.assertRaises(Ambiguous),
        ):
            self.plan()

    def test_missing_never_falls_back_to_same_basename(self):
        page = self.box.page

        def moved(folder, cursor):
            if folder == "12":
                return Page(())
            if folder == "10":
                return Page(
                    (
                        *page(folder, cursor).items,
                        Item("999", "10", "Scale.xlsx", "file"),
                    )
                )
            return page(folder, cursor)

        with (
            patch.object(self.box, "page", side_effect=moved),
            self.assertRaises(Missing),
        ):
            self.plan()

    def test_metadata_drift_after_read(self):
        before = self.box.metadata("20")
        with (
            patch.object(
                self.box, "metadata", side_effect=[before, replace(before, version="9")]
            ),
            self.assertRaises(Changed),
        ):
            self.plan()

    def test_digest_mismatch(self):
        path = self.folder / SOURCE_PATH
        path.write_bytes(b"X" * path.stat().st_size)
        with self.assertRaises(Changed):
            self.plan()

    def test_changed_version_and_currentness(self):
        original = self.plan()
        self.assertEqual(recheck(self.box, original.manifest), Currentness.CURRENT)
        snapshot(self.folder, 4)
        updated = Snapshot(self.folder)
        self.assertEqual(recheck(updated, original.manifest), Currentness.OUTDATED)
        self.assertNotEqual(
            prepare(updated, "10", REPORT_PATH).manifest.identity,
            original.manifest.identity,
        )
        self.assertEqual(original.source, sample()[SOURCE_PATH])

    def test_missing_unavailable_and_unsafe_snapshot(self):
        plan = self.plan()
        path = self.folder / SOURCE_PATH
        path.unlink()
        self.assertEqual(recheck(self.box, plan.manifest), Currentness.BLOCKED)
        path.symlink_to(self.folder / REPORT_PATH)
        self.assertEqual(recheck(self.box, plan.manifest), Currentness.UNKNOWN)
        with self.assertRaises(Blocked):
            self.box.download("21", "4", 1024)
        with (
            patch.object(self.box, "page", return_value=Page((), "same")),
            self.assertRaises(Blocked),
        ):
            self.plan()
