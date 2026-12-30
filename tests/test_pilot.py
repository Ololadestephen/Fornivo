import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock

from fornivo.pilot import Pilot, Tickets
from fornivo.release import Readiness, canonical, digest
from fornivo.scope import Blocked
from fornivo.tables import check_table
from gate0.fixture import package


def mock_worker(role, name, data):
    return check_table(name, data, packed=role == "replay")


class PilotTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "count.sqlite"
        self.api = Pilot(Tickets(self.path, 1, 4102444800), mock_worker, "unused")
        self.args = ([{"name": "private.csv", "size": 3}], b"a,b")
        self.review = self.api.handle("review", *self.args)

    def test_replay_and_privacy(self):
        token = self.review["ticket"]
        result = self.api.handle("verify", *self.args, token, "verify")
        self.assertEqual(result["receipt"]["result"]["readiness"], "STRUCTURE VERIFIED")
        for bad in ("", token):
            with self.assertRaises(Blocked):
                self.api.handle("download", *self.args, bad, "export")
        data = self.api.handle("download", *self.args, result["ticket"], "export")
        self.assertEqual(digest(data), self.review["summary"]["archive"])
        for sensitive in (token.encode(), b"private.csv", result["ticket"].encode()):
            self.assertNotIn(sensitive, self.path.read_bytes())
        with self.assertRaises(Blocked):
            Tickets(self.path, 1, 4102444800).issue("another", "review")

    def test_expiry_change_and_consent(self):
        token = self.review["ticket"]
        with self.assertRaises(Blocked):
            self.api.handle("verify", *self.args, token)
        with self.assertRaises(Blocked):
            self.api.handle("verify", self.args[0], b"c,d", token, "verify")
        self.api.tickets.deadline = 0
        with self.assertRaises(Blocked):
            self.api.handle("verify", *self.args, token, "verify")

    def test_bad_worker_cannot_issue_export(self):
        self.api.worker = Mock(return_value={})
        with self.assertRaises(Blocked):
            self.api.handle("verify", *self.args, self.review["ticket"], "verify")
        with self.assertRaises(Blocked):
            self.api.handle("verify", *self.args, self.review["ticket"], "verify")

    def test_refresh_ack(self):
        ticket = self.api.tickets.issue(
            digest(canonical(self.review["summary"])), Readiness.REFRESH_REQUIRED
        )
        with self.assertRaises(Blocked):
            self.api.handle("download", *self.args, ticket, "export")
        self.assertTrue(
            self.api.handle("download", *self.args, ticket, "export-refresh")
        )

    def test_source_prompt(self):
        files = package(4)
        report = files["Report.xlsx"]
        self.assertEqual(
            self.api.handle(
                "review", [{"name": "Report.xlsx", "size": len(report)}], report
            ),
            {"missing": "Inputs/Rates.xlsx"},
        )
