import unittest
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fornivo.__main__ import main
from tests.samples import REPORT_PATH, snapshot


class CommandTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)
        snapshot(self.path)
        self.args = [str(self.path), "--ledger", str(self.path / "ledger.sqlite")]
        self.out = StringIO()
        self.enterContext(redirect_stdout(self.out))
        self.enterContext(redirect_stderr(self.out))

    def test_decline_and_return(self):
        with patch("builtins.input", return_value="n"):
            self.assertEqual(main([*self.args, "--report", REPORT_PATH]), 0)
        self.assertIn("No files approved", self.out.getvalue())
        self.assertIn("entire workbooks", self.out.getvalue())
        snapshot(self.path, 4)
        self.assertEqual(main([*self.args, "--history"]), 0)
        self.assertIn("OUTDATED UNVERIFIED", self.out.getvalue())

    def test_approval_alone_never_exports(self):
        output = self.path / "unverified.zip"
        with patch("builtins.input", return_value="y"):
            self.assertEqual(
                main([*self.args, "--report", REPORT_PATH, "--output", str(output)]), 1
            )
        self.assertFalse(output.exists())
        self.assertIn("Independent evidence required", self.out.getvalue())
