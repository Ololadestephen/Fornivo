"""Real local pilot and socket transport. Mocked OAuth and Box account only."""

import socket
import threading
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from fornivo.box_bridge import Channel, listen
from fornivo.box_session import Controller
from fornivo.pilot import Pilot
from fornivo.public import BoxRoutes, Web, pilot_tickets
from fornivo.release import canonical
from fornivo.scope import Blocked
from tests.test_pilot import mock_worker


class SessionTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tickets = pilot_tickets(Path(tmp.name) / "db", 4102444800)
        self.app = Mock()
        self.app.authorize.return_value = "https://account.box.com/test"
        self.app.exchange_code.return_value = "private-token"
        self.controller = Controller(self.app)
        self.remote = Mock(token="private-token")
        self.remote.folders.return_value = {
            "folders": [{"id": "3", "name": "Folder"}],
            "next": "",
        }
        self.remote.save.return_value = {"folder": "7"}
        mock = patch("fornivo.box_session.Account", return_value=self.remote)
        mock.start()
        self.addCleanup(mock.stop)
        parent, child = socket.socketpair()
        thread = threading.Thread(
            target=listen, args=(self.controller, child), daemon=True
        )
        thread.start()
        channel = Channel(parent)
        self.addCleanup(thread.join, 2)
        self.addCleanup(parent.close)
        self.addCleanup(channel.reader.close)
        self.web = Web(
            "https://example.org",
            Pilot(self.tickets, mock_worker, "none"),
            controller=channel,
        )
        self.api = BoxRoutes(self.web)
        self.env = {
            "HTTP_ORIGIN": self.web.origin,
            "HTTP_X_FILES": '[{"name":"a.csv","size":3}]',
        }
        review = self.pilot("review")
        self.result = self.pilot("verify", review["ticket"], "verify")
        self.archive = self.pilot("download", self.result["ticket"], "export")
        self.env["HTTP_X_TICKET"] = self.result["box_ticket"]
        self.delivery = self.result["delivery"]

    def pilot(self, action, ticket="", consent=""):
        return self.web.process(
            {
                **self.env,
                "PATH_INFO": "/api/" + action,
                "HTTP_X_TICKET": ticket,
                "HTTP_X_APPROVE": consent,
            },
            b"a,b",
        )

    def box_request(self, action, body, consent=""):
        return self.api.process(
            {**self.env, "PATH_INFO": "/api/box/" + action, "HTTP_X_APPROVE": consent},
            body if isinstance(body, bytes) else canonical(body),
        )

    def sign_in(self):
        auth = self.box_request("begin", self.delivery, "export")
        params = {"code": "code", "state": auth["state"]}
        page = self.box_request("connect", params)
        self.assertNotIn("private-token", str(page))
        with self.assertRaises(Blocked):
            self.box_request("connect", params)
        return "save:0:" + page["release"]

    def test_verified_one_use_and_independent_download(self):
        consent = self.sign_in()
        saved = self.box_request("save", self.archive, consent)
        self.assertTrue(saved["revoked"])
        files = self.remote.save.call_args.args[2]
        self.assertEqual(list(files)[-1], "Fornivo-table.zip")
        self.assertEqual(files["Fornivo-table.zip"], self.archive)
        self.assertEqual(files["Verification.json"], self.delivery["receipt"].encode())
        self.app.revoke.assert_called_once_with("private-token")
        with self.assertRaises(Blocked):
            self.box_request("save", self.archive, consent)
        self.assertEqual(
            self.pilot("download", self.result["ticket"], "export"), self.archive
        )

    def test_wrong_consent_or_substitution(self):
        with self.assertRaises(Blocked):
            self.box_request("begin", self.delivery)
        with self.assertRaises(Blocked):
            self.box_request("begin", {**self.delivery, "guide": "bad"}, "export")
        consent = self.sign_in()
        with self.assertRaises(Blocked):
            self.box_request("save", b"other", consent)
        self.remote.save.assert_not_called()
        self.app.revoke.assert_called_once()

    def test_reject_cross_origin_and_wrong_ticket(self):
        with (
            patch.dict(self.env, HTTP_ORIGIN="https://other.test"),
            self.assertRaises(Blocked),
        ):
            self.box_request("begin", self.delivery, "export")
        with (
            patch.dict(self.env, HTTP_X_TICKET=self.result["ticket"]),
            self.assertRaises(Blocked),
        ):
            self.box_request("begin", self.delivery, "export")
        self.app.authorize.assert_not_called()

    def test_state_and_destination(self):
        self.box_request("begin", self.delivery, "export")
        with self.assertRaises(Blocked):
            self.box_request("connect", {"code": "code", "state": "wrong"})
        self.app.exchange_code.assert_not_called()
        consent = self.sign_in()
        with self.assertRaises(Blocked):
            self.box_request("folders", {"id": "99", "more": False})
        self.box_request("folders", {"id": "3", "more": False})
        with self.assertRaises(Blocked):
            self.box_request("save", self.archive, consent)
        self.remote.save.assert_not_called()

    def test_cancel_and_expiry(self):
        self.sign_in()
        self.box_request("cancel", {})
        self.sign_in()
        with (
            patch("fornivo.box_session.monotonic", return_value=float("inf")),
            self.assertRaises(Blocked),
        ):
            self.box_request("folders", {"id": "0", "more": False})
        self.assertEqual(self.app.revoke.call_count, 2)
        self.assertFalse(self.controller.sessions)
