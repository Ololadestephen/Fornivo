import unittest
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from fornivo.pilot import Pilot, Tickets
from fornivo.public import Web, application, assets, pilot_tickets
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

    def test_judging_window_matches_public_notice(self):
        cutoff = int(datetime(2027, 1, 14, tzinfo=UTC).timestamp())
        tickets = pilot_tickets(self.path, cutoff)
        page = assets(tickets, "https://example.org")["/workspace"][1]
        self.assertIn(b"14 January 2027 at 00:00 UTC", page)
        self.assertIn(b"25 shared attempts", page)
        api = Pilot(tickets, mock_worker, "unused")
        with patch("fornivo.pilot.time.time", return_value=cutoff - 1):
            review = api.handle("review", *self.args)
            result = api.handle("verify", *self.args, review["ticket"], "verify")
            pending = api.handle("review", *self.args)
        with patch("fornivo.pilot.time.time", return_value=cutoff):
            with self.assertRaises(Blocked):
                api.handle("review", *self.args)
            with self.assertRaises(Blocked):
                api.handle("verify", *self.args, pending["ticket"], "verify")
            self.assertTrue(
                api.handle("download", *self.args, result["ticket"], "export")
            )

    def test_visitor_quota_keeps_four_existing_checks_across_restarts(self):
        original = Tickets(self.path, 20, 4102444800)
        for _ in range(4):
            original.claim(original.issue("sample", "review"), "sample", run=True)
        tickets = pilot_tickets(self.path, 4102444800)
        pending = tickets.issue("pending", "review")
        for _ in range(25):
            tickets = pilot_tickets(self.path, 4102444800)
            tickets.claim(tickets.issue("visitor", "review"), "visitor", run=True)
        reopened = pilot_tickets(self.path, 4102444800)
        with self.assertRaises(Blocked):
            reopened.claim(pending, "pending", run=True)
        with self.assertRaises(Blocked):
            reopened.issue("another", "review")

    def test_availability_is_read_only_and_shared_across_restarts(self):
        pause = self.path.with_name("pause")
        web = Web("https://example.org", self.api, pause)
        app = application(web)

        def availability(state, remaining):
            start = Mock()
            env = {"PATH_INFO": "/api/availability", "REQUEST_METHOD": "GET"}
            body = app(env, start)
            code, headers = start.call_args.args
            self.assertEqual(code, "200 OK")
            self.assertEqual(dict(headers)["Cache-Control"], "no-store")
            self.assertEqual(
                body, [canonical({"state": state, "remaining": remaining})]
            )
            self.assertEqual(app.route({**env, "REQUEST_METHOD": "POST"})[0], 404)

        before = self.path.read_bytes()
        availability("open", 1)
        pause.touch()
        availability("paused", 1)
        pause.unlink()
        with patch("fornivo.public.time.time", return_value=4102444800):
            availability("ended", 1)
        self.assertEqual(self.path.read_bytes(), before)
        self.api.handle("verify", *self.args, self.review["ticket"], "verify")
        availability("exhausted", 0)
        self.api.tickets = pilot_tickets(self.path, 4102444800)
        availability("open", 25)
        for _ in range(4):
            self.api.tickets.claim(self.api.tickets.issue("x", "review"), "x", run=True)
        self.api.tickets = pilot_tickets(self.path, 4102444800)
        availability("open", 24)

    def test_home_and_share_metadata_use_only_configured_origin(self):
        pages = assets(pilot_tickets(self.path, 4102444800), "https://example.org/")
        home = pages["/"][1]
        self.assertIn(b"Visitors share 25 verification attempts", home)
        self.assertIn(b"https://example.org/preview.png", home)
        self.assertIn(b'href="/demo"', home)
        self.assertIn(b'href="/workspace?sample=1"', pages["/demo"][1])
        self.assertEqual(pages["/demo"], pages["/demo/"])
        self.assertNotIn(b"{{", home)
        self.assertNotIn(b"/pilot.js", home)
        self.assertIn(b"/pilot.js", pages["/workspace"][1])
        self.assertEqual(pages["/workspace"], pages["/workspace/"])
        self.assertEqual(pages["/preview.png"][0], "image/png")
        self.assertNotIn("/live.js", pages)

    def test_replay_and_privacy(self):
        token = self.review["ticket"]
        result = self.api.handle("verify", *self.args, token, "verify")
        self.assertEqual(result["receipt"]["result"]["readiness"], "STRUCTURE VERIFIED")
        delivery = result["delivery"]
        self.assertEqual(delivery["archive"], self.review["summary"]["archive"])
        self.assertIn("STRUCTURE VERIFIED", delivery["guide"])
        self.assertNotIn("private.csv", delivery["receipt"])
        self.assertNotIn(token, delivery["receipt"])
        for bad in ("", token):
            with self.assertRaises(Blocked):
                self.api.handle("download", *self.args, bad, "export")
        data = self.api.handle("download", *self.args, result["ticket"], "export")
        self.assertEqual(digest(data), self.review["summary"]["archive"])
        for sensitive in (token.encode(), b"private.csv", result["ticket"].encode()):
            self.assertNotIn(sensitive, self.path.read_bytes())
        with self.assertRaises(Blocked):
            Tickets(self.path, 1, 4102444800).issue("another", "review")

    def test_maintenance_preserves_approval_and_attempt(self):
        pause = self.path.with_name("pause")
        pause.touch()
        api = Web("https://example.org", self.api, pause)
        env = {
            "HTTP_ORIGIN": api.origin,
            "PATH_INFO": "/api/verify",
            "HTTP_X_FILES": canonical(self.args[0]).decode(),
            "HTTP_X_APPROVE": "verify",
            "HTTP_X_TICKET": self.review["ticket"],
        }
        with self.assertRaisesRegex(Blocked, "paused"):
            api.process(env, self.args[1])
        pause.unlink()
        self.assertIn("delivery", api.process(env, self.args[1]))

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
