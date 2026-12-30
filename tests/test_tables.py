import unittest

from fornivo.release import digest
from fornivo.scope import Blocked
from fornivo.tables import Table, check_table, inspect_table


class Tables(unittest.TestCase):
    def test_original_and_archive_match(self):
        for name, data in [
            ("sales.CSV", b'\xef\xbb\xbf"Region",Total\r\nNorth,-1.55\r\n'),
            ("region.tsv", "Region\tTotal\nQuébec\t+10\n".encode()),
        ]:
            summary = inspect_table(name, data)
            item = Table(name, data, summary)
            self.assertEqual(summary["rows"], 2)
            self.assertEqual(summary["columns"], 2)
            self.assertEqual(summary["sha256"], digest(data))
            archive = item.archive()
            self.assertEqual(item.archive(), archive)
            self.assertEqual(
                check_table(name, archive, packed=True)["table"],
                check_table(name, data, packed=False)["table"],
            )
            with self.assertRaises(Blocked):
                check_table("other.csv", archive, packed=True)

    def test_unsupported(self):
        for data in [
            b"sep=|\na|=1+1",
            b"",
            b"\xff",
            b"a,b\n3",
            b"foo\x00",
            b"a," * 257,
            b'"unfinished',
            b"=1+1",
            b'" @x"',
            b"-1+1",
            b"\ttext",
            b'"\r=5"',
            "＋CMD".encode(),
            b'"item;=5"',
            b"a\n" * 50001,
        ]:
            with self.subTest(data=data[:10]), self.assertRaises(Blocked):
                inspect_table("test.csv", data)
        for path in ["../a.csv", "hello.xls", "dir/a.csv"]:
            with self.assertRaises(Blocked):
                inspect_table(path, b"a,b")
