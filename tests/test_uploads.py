"""Direct upload validation and local history. No external services."""

import stat
import unittest
from contextlib import closing
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from fornivo.ledger import Ledger
from fornivo.opc import MAX_FILE
from fornivo.release import Currentness, digest
from fornivo.scope import Blocked
from fornivo.uploads import NeedsSource, Uploads, resolve, unpack
from tests.samples import REPORT_PATH, SOURCE_PATH, rewrite, sample


def package(files):
    buf = BytesIO()
    with ZipFile(buf, "w", compression=ZIP_DEFLATED) as zip_file:
        for name, data in files.items():
            zip_file.writestr(name, data)
    return buf.getvalue()


class UploadTests(unittest.TestCase):
    def setUp(self):
        files = sample()
        self.report = files[REPORT_PATH]
        self.source = files[SOURCE_PATH]
        self.loose = {"Scale.xlsx": self.source, "Forecast.xlsx": self.report}

    def test_report_alone_identifies_target(self):
        self.assertEqual(
            resolve({"Forecast.xlsx": self.report}),
            NeedsSource("Forecast.xlsx", "Data Files/Scale.xlsx"),
        )
        with self.assertRaises(Blocked):
            resolve({"Scale.xlsx": self.source})

    def test_loose_pair_matches_directory_zip_in_either_order(self):
        plan = resolve(self.loose)
        self.assertEqual(plan.manifest.root, "upload")
        self.assertEqual(plan.manifest.source.version, digest(self.source))
        self.assertEqual(
            plan.manifest.paths, ("Forecast.xlsx", "Data Files/Scale.xlsx")
        )
        self.assertEqual(
            plan.archive(), resolve(dict(reversed(self.loose.items()))).archive()
        )
        self.assertEqual(resolve(unpack(plan.archive()), packed=True), plan)
        self.assertEqual(
            unpack(plan.archive()),
            dict(zip(plan.manifest.paths, [self.report, self.source], strict=True)),
        )

    def test_zip_preserves_nested_paths_and_only_file_bytes(self):
        data = package({"May/": b"", "May/Data Files/": b"", **sample()})
        plan = resolve(unpack(data), packed=True)
        self.assertEqual(unpack(plan.archive()), sample())
        self.assertEqual(plan.manifest.paths, (REPORT_PATH, SOURCE_PATH))
        with self.assertRaises(Blocked):
            resolve(unpack(package(self.loose)), packed=True)

    def test_reject_wrong_ambiguous_unsupported_or_transitive(self):
        for pair in (
            {"Wrong.xlsx": self.source},
            {"scale.xlsx": self.source},
            {"forecast.xlsx": self.source},
            {"Scale.xlsx": self.report},
            {
                "Scale.xlsx": rewrite(
                    self.source, {}, {"xl/vbaProject.bin": b"unsupported"}
                )
            },
            {"Scale.xlsm": self.source},
            {"Scale.xlsx": b"bad"},
        ):
            with self.subTest(name=list(pair)), self.assertRaises(Blocked):
                resolve({"Forecast.xlsx": self.report, **pair})

    def test_unsafe_zip_never_extracts(self):
        symlink = ZipInfo("symlink.xlsx")
        symlink.external_attr = (stat.S_IFLNK | 0o777) << 16
        for file in (
            "../escape.xlsx",
            "/escape.xlsx",
            "a\\b.xlsx",
            "other.txt",
            "report.XLSX",
            symlink,
        ):
            with self.subTest(file=file), self.assertRaises(Blocked):
                unpack(package({"Report.xlsx": self.report, file: self.source}))
        for content in (
            b"not an archive",
            package(self.loose)[:-15],
            package({**self.loose, "extra.xlsx": self.report}),
            package({"too-large.xlsx": b"0" * (1 + MAX_FILE), "b.xlsx": self.report}),
        ):
            with self.assertRaises(Blocked):
                unpack(content)

    def test_changed_source_invalidates_previous_approval_after_restart(self):
        with TemporaryDirectory() as temp:
            db = Path(temp) / "local.sqlite"
            with closing(Ledger(db)) as ledger:
                plan = resolve(self.loose)
                key = ledger.create(plan)
                Uploads(ledger).scope(key, plan.manifest.identity, plan.manifest.paths)
                other = ledger.create(
                    resolve(
                        {
                            "Forecast.xlsx": self.report,
                            "Scale.xlsx": sample(4)[SOURCE_PATH],
                        }
                    )
                )
            with closing(Ledger(db)) as ledger:
                service = Uploads(ledger)
                self.assertEqual(service.open(other).currentness, Currentness.CURRENT)
                old = service.open(key)
                self.assertEqual(old.currentness, Currentness.OUTDATED)
                self.assertFalse(old.scope_approved)
                self.assertEqual(old.record.archive, plan.archive())
                with self.assertRaises(Blocked):
                    service.current(key)
