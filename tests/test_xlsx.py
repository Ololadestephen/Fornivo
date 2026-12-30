import unittest
from io import BytesIO
from zipfile import ZipFile, ZipInfo

from fornivo.opc import MAX_PART
from fornivo.scope import Blocked
from fornivo.xlsx import inspect
from gate0.fixture import REPORT, SOURCE, package
from tests.samples import REPORT_PATH, SOURCE_PATH, rewrite, sample


class ReaderTest(unittest.TestCase):
    def setUp(self):
        self.report = package(3)[REPORT]

    def test_nonstandard_names_order_ids_cells_and_encoding(self):
        files = sample()
        report = inspect(files[REPORT_PATH])
        self.assertEqual(report.target, "Data Files/Scale.xlsx")
        (check,) = report.checks
        self.assertEqual(
            (check.cell, check.saved, check.source_sheet, check.source_cell),
            ("C5", "20", "FX Rates", "D8"),
        )
        self.assertEqual(
            inspect(files[SOURCE_PATH], source=True).numbers[("FX Rates", "D8")], "3"
        )

    def test_unsafe_targets_are_never_followed(self):
        for path in (
            "../secret.xlsx",
            "%2e%2e/secret.xlsx",
            "file:///abc.xlsx",
            "/absolute.xlsx",
            "C:/file.xlsx",
            "https://invalid/Book.xlsx",
            "//share/file.xlsx",
            "folder%2fabc.xlsx",
            "folder%255cabc.xlsx",
            "a\\b.xlsx",
            "other.xlsm",
            "report.xlsx?version=7",
            "a//b.xlsx",
            "a%00.xlsx",
            "NUL.xlsx",
        ):
            with self.subTest(path=path), self.assertRaises(Blocked):
                inspect(rewrite(self.report, {SOURCE: path}))

    def test_forbidden_features(self):
        for old, new in [
            ("[1]Sheet1!A1*10", "WEBSERVICE(&quot;https://invalid&quot;)"),
            ("[1]Sheet1", "[2]Sheet1"),
            ("<f>", '<f t="array">'),
            ("externalBook", "ddeLink"),
            ("externalBook", "oleLink"),
            ("rId2", "rId1"),
            ("<sheet ", '<sheet state="hidden" '),
            ("<sheetData>", "<drawing/><sheetData>"),
            ("<sheets>", "<definedNames/><sheets>"),
            ("sheet.main", "sheet.macroEnabled.main"),
            ('TargetMode="External"', 'TargetMode="Internal"'),
            ("A1", "XFE1"),
            ("A1", "A1048577"),
            ("<workbook ", "<!DOCTYPE workbook><workbook "),
            ("</workbook>", ""),
            ("<v>20</v>", "<v>NaN</v>"),
        ]:
            with self.subTest(change=new), self.assertRaises(Blocked):
                inspect(rewrite(self.report, {old: new}))

    def test_ignores_only_known_unused_defaults_and_matching_relationship_types(self):
        rels = "application/vnd.openxmlformats-package.relationships+xml"
        additions = (
            '<Default Extension="png" ContentType="image/png"/>'
            '<Default Extension="jpeg" ContentType="image/jpeg"/>'
            f'<Override PartName="/_rels/.rels" ContentType="{rels}"/>'
        )
        styled = rewrite(self.report, {"</Types>": additions + "</Types>"})
        self.assertEqual(inspect(styled), inspect(self.report))
        for change in (
            {"image/png": "image/other"},
            {"image/jpeg": "text/plain"},
            {additions: additions * 2},
            {additions: additions.replace(rels, "text/xml")},
        ):
            with self.subTest(change=change), self.assertRaises(Blocked):
                inspect(rewrite(styled, change))
        with self.assertRaises(Blocked):
            inspect(rewrite(styled, {}, {"xl/media/img.png": b"test"}))

    def test_bad_archives_and_unlisted_parts(self):
        for data in (
            b"<html/>",
            self.report[:-45],
            *(
                rewrite(self.report, {}, {k: b"<x/>"})
                for k in (
                    "xl/vbaProject.bin",
                    "xl/connections.xml",
                    "../evil.xml",
                    "XL/workbook.xml",
                )
            ),
            rewrite(self.report, {}, {"large.xml": b"x" * (MAX_PART + 1)}),
        ):
            with self.assertRaises(Blocked):
                inspect(data)
        archive = BytesIO()
        with ZipFile(archive, "w") as out:
            link = ZipInfo("linked.xml")
            link.external_attr = 0o120777 << 16
            out.writestr(link, b"<x/>")
        with self.assertRaisesRegex(Blocked, "Unsafe ZIP"):
            inspect(archive.getvalue())

    def test_source_cannot_itself_link(self):
        with self.assertRaisesRegex(Blocked, "Transitive"):
            inspect(self.report, source=True)
