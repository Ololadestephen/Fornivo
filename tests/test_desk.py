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
from urllib.parse import quote

from fornivo.ledger import Ledger
from fornivo.release import Readiness
from fornivo.snapshot import Snapshot
from fornivo.workspace import LocalServer
from tests.samples import REPORT_PATH, SOURCE_PATH, sample, snapshot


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

    def upload(self, files, expected=200, *, header=None, origin=None):
        body = b"".join(files.values())
        entries = [{"name": k, "size": len(v)} for k, v in files.items()]
        with closing(http.client.HTTPConnection(self.host, timeout=5)) as c:
            c.request(
                "POST",
                "/api/upload",
                body,
                {
                    "Cookie": self.cookie,
                    "Origin": origin or "http://" + self.host,
                    "Content-Type": "application/octet-stream",
                    "X-Fornivo-Files": quote(
                        json.dumps(entries if header is None else header)
                    ),
                },
            )
            response = c.getresponse()
            value = json.loads(response.read())
            self.assertEqual(response.status, expected, value.get("error"))
            return value

    def test_direct_upload_boundary(self):
        files = sample()
        pair = {"Forecast.xlsx": files[REPORT_PATH], "Scale.xlsx": files[SOURCE_PATH]}
        self.upload(pair, 409)
        self.call("disconnect")
        self.upload(pair, 403, origin="https://example.org")
        self.upload(pair, 409, header=[{"name": "Forecast.xlsx", "size": 1}])
        self.upload(pair, 409, header=[{"name": "../Forecast.xlsx", "size": 100}])
        self.assertEqual(
            self.upload({"Forecast.xlsx": files[REPORT_PATH]})["missing"]["target"],
            "Data Files/Scale.xlsx",
        )
        self.assertEqual(self.call("history")["rows"], [])
        direct = self.upload(pair)
        self.assertEqual(direct["manifest"]["root"], "upload")
        self.call("download", 409, **self.consent(direct))
        original = self.cookie
        self.cookie = original.split("=")[0] + "=unrelated"
        self.assertEqual(self.call("history")["rows"], [])
        self.call("open", 409, key=direct["key"])
        self.cookie = original
        self.assertEqual(len(self.call("history")["rows"]), 1)

    @patch(
        "fornivo.desk.verify",
        return_value={"readiness": Readiness.REFRESH_REQUIRED, "mode": "mock only"},
    )
    def test_mock_direct_zip_export_and_drift(self, verify):
        self.call("disconnect")
        files = sample()
        report, source = files[REPORT_PATH], files[SOURCE_PATH]
        direct = self.upload({"Scale.xlsx": source, "Forecast.xlsx": report})
        self.call("verify", cleanup=True, budget=50, **self.consent(direct))
        self.desk.task.thread.join()
        verify.assert_called_once()
        approved = self.call("open", key=direct["key"])
        archive = self.call("download", **self.consent(approved))
        again = self.upload({"Delivery.zip": archive})
        self.assertEqual(again["identity"], direct["identity"])
        self.assertIsNone(again["proof"])
        before = self.call("open", key=direct["key"])
        self.upload({"Scale.xlsx": sample(4)[SOURCE_PATH], "Forecast.xlsx": report})
        self.call("download", 409, **self.consent(before))
        self.assertEqual(self.call("open", key=direct["key"])["current"], "OUTDATED")
