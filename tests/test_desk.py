"""Real local HTTP and ledger. Box and Fly are explicitly mocked."""

import http.client
import json
import unittest
from contextlib import closing
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest.mock import patch

from fornivo.ledger import Ledger
from fornivo.release import Readiness
from fornivo.snapshot import Snapshot
from fornivo.workspace import LocalServer
from tests.samples import snapshot


class DeskTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        snapshot(self.root)
        server = LocalServer(None, 0, root=self.root / "desk")
        Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True
        ).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.desk = server.desk
        self.desk.cli = Path(__file__)
        self.host = server.host
        with closing(http.client.HTTPConnection(self.host)) as c:
            c.request("GET", "/")
            self.cookie = c.getresponse().getheader("Set-Cookie").split(";")[0]
        self.reader = Snapshot(self.root)
        self.desk.attach(self.cookie.split("=")[1], self.reader, "123")

    def call(self, action, expected=200, **kwargs):
        with closing(http.client.HTTPConnection(self.host, timeout=5)) as c:
            c.request(
                "POST",
                "/api/live",
                json.dumps(dict(action=action, **kwargs)),
                {
                    "Cookie": self.cookie,
                    "Origin": "http://" + self.host,
                    "Content-Type": "application/json",
                },
            )
            r = c.getresponse()
            data = r.read()
            self.assertEqual(r.status, expected, data[:120])
            if r.getheader("Content-Type") == "application/zip":
                return data
            return json.loads(data)

    def review(self):
        picked = self.call("browse", folder="11")["items"]
        report = next(x for x in picked if x["type"] == "file")
        return self.call("review", folder="11", **report)

    def consent(self, r):
        m = r["manifest"]
        return {
            "head": r["head"],
            "identity": r["identity"],
            "key": r["key"],
            "paths": [m["report"]["path"], m["source"]["path"]],
            "whole": True,
            "archive": m["archive_sha256"],
            "proof": r["proofDigest"],
            "refresh": True,
        }

    @patch(
        "fornivo.desk.verify",
        return_value={"readiness": Readiness.REFRESH_REQUIRED, "mode": "mock only"},
    )
    def test_mock_transport_real_export_and_drift(self, verify):
        review = self.review()
        approval = self.consent(review)
        self.call("download", 409, **approval)
        self.call("verify", 409, cleanup=False, budget=50, **approval)
        verify.assert_not_called()
        self.call("verify", cleanup=True, budget=50, **approval)
        self.desk.task.thread.join()
        verify.assert_called_once()
        self.call("verify", 409, cleanup=True, budget=50, **approval)

        def reopen():
            return self.call("open", key=review["key"])

        checked = reopen()
        self.call("download", 409, **{**self.consent(checked), "refresh": False})
        checked = reopen()
        data = self.call("download", **self.consent(checked))
        self.assertEqual(sha256(data).hexdigest(), approval["archive"])
        fresh = reopen()
        snapshot(self.root, 4)
        self.desk.reader = Snapshot(self.root)
        self.call("download", 409, **self.consent(fresh))
        self.assertEqual(reopen()["current"], "OUTDATED")
        self.assertEqual(len(self.call("history")["rows"]), 1)
        with closing(Ledger(self.desk.db)) as db:
            self.assertEqual(
                sum(e["kind"] == "EXPORTED" for e in db.read(review["key"]).events), 1
            )

    def test_cross_browser_and_account_isolation(self):
        review = self.review()
        original = self.cookie
        self.cookie = "other=bad"
        self.call("history", 409)
        self.cookie = original
        self.call("disconnect")
        self.desk.attach(original.split("=")[1], self.reader, "456")
        self.assertEqual(self.call("history")["rows"], [])
        self.call("open", 409, key=review["key"])
