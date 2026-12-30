import unittest
from io import BytesIO
from xml.etree import ElementTree
from zipfile import ZipFile

from gate0.fixture import REPORT, SOURCE, hashes, package


class FixtureTest(unittest.TestCase):
    def test_same_report_distinct_inputs(self):
        self.assertEqual(package(None)[REPORT], package(3)[REPORT])
        self.assertEqual(package(4)[REPORT], package(3)[REPORT])
        self.assertNotEqual(hashes(package(3))[SOURCE], hashes(package(4))[SOURCE])
        self.assertNotIn(SOURCE, package(None))

    def test_link_and_caches(self):
        for fresh, rate in [(False, 2), (True, 3)]:
            with ZipFile(BytesIO(package(3, fresh=fresh)[REPORT])) as archive:
                xml = {
                    p: ElementTree.fromstring(archive.read(p))
                    for p in archive.namelist()
                }
            link = xml["xl/externalLinks/_rels/externalLink1.xml.rels"][0]
            self.assertEqual(link.get("TargetMode"), "External")
            self.assertEqual(link.get("Target"), "Inputs/Rates.xlsx")
            sheet = xml["xl/worksheets/sheet1.xml"]
            self.assertEqual(sheet.findtext(".//{*}f"), "[1]Sheet1!A1*10")
            self.assertEqual(sheet.findtext(".//{*}v"), str(rate * 10))
            self.assertEqual(
                xml["xl/externalLinks/externalLink1.xml"].findtext(".//{*}v"), str(rate)
            )

    def test_reject_other_inputs(self):
        with self.assertRaises(ValueError):
            package(5)
