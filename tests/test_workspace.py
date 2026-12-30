import http.client
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest.mock import Mock

from fornivo.catalog import compare, validate_consent
from fornivo.release import Currentness, prepare
from fornivo.scope import Blocked
from fornivo.snapshot import Snapshot
from fornivo.workspace import LocalServer
from tests.samples import REPORT_PATH, SOURCE_PATH, snapshot


class ReviewTest(unittest.TestCase):
    def test_changed_missing_and_unavailable(self):
        with TemporaryDirectory() as temp:
            path = Path(temp)
            snapshot(path)
            plan = prepare(Snapshot(path), "10", REPORT_PATH)
            status, files = compare(path, plan.manifest)
            self.assertEqual(status, Currentness.CURRENT)
            self.assertNotIn("id", files[0])
            snapshot(path, 4)
            status, files = compare(path, plan.manifest)
            self.assertEqual(status, Currentness.OUTDATED)
            self.assertEqual([i["match"] for i in files], ["Matched", "Changed"])
            (path / SOURCE_PATH).unlink()
            self.assertEqual(compare(path, plan.manifest)[0], Currentness.BLOCKED)
            (path / "box.json").unlink()
            self.assertEqual(compare(path, plan.manifest)[0], Currentness.UNKNOWN)

    def test_no_partial_or_reused_consent(self):
        item = {
            "files": [{"path": REPORT_PATH}, {"path": SOURCE_PATH}],
            "archive": "one",
            "receipt": "two",
        }
        valid = {
            "paths": [REPORT_PATH, SOURCE_PATH],
            "archive": "one",
            "receipt": "two",
            "refresh": True,
            "whole_files": True,
        }
        validate_consent(item, valid)
        for field, value in (
            ("paths", [REPORT_PATH]),
            ("archive", "other"),
            ("receipt", "old"),
            ("refresh", False),
            ("whole_files", 1),
        ):
            with self.subTest(field=field), self.assertRaises(Blocked):
                validate_consent(item, {**valid, field: value})


class PrivateRoutesTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        cfg = Path(temp.name) / "settings.json"
        cfg.write_text(
            json.dumps(
                dict.fromkeys(
                    [
                        "run",
                        "origin",
                        "snapshot",
                        "history",
                        "name",
                        "index_sha256",
                        "history_sha256",
                        "ledger_sha256",
                    ],
                    "test",
                )
            )
        )
        self.server = LocalServer(cfg, 0)
        self.server.catalog = Mock()
        Thread(
            target=self.server.serve_forever,
            kwargs={"poll_interval": 0.01},
            daemon=True,
        ).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def request(self, method, path, **headers):
        client = http.client.HTTPConnection(self.server.host, timeout=3)
        self.addCleanup(client.close)
        client.request(method, path, headers=headers)
        return client.getresponse()

    def test_private_paths_and_origins(self):
        self.assertEqual(
            self.request("GET", "/../.evidence/private.sqlite").status, 404
        )
        self.assertEqual(
            self.request("GET", "/api/releases", Host="example.org").status, 403
        )
        self.assertEqual(
            self.request("POST", "/api/export", Origin="https://example.org").status,
            403,
        )
        self.assertEqual(self.request("POST", "/api/export").status, 403)
        self.server.catalog.export.assert_not_called()

    def test_fail_closed_no_debug_details(self):
        self.server.catalog.results.side_effect = OSError("confidential")
        response = self.request("GET", "/api/releases")
        self.assertEqual(response.status, 409)
        self.assertNotIn(b"confidential", response.read())
        self.assertEqual(response.getheader("Cache-Control"), "no-store")

    def test_incoming_link_opens_only_static_shell(self):
        headers = {"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "document"}
        self.assertEqual(self.request("GET", "/", **headers).status, 200)
        self.assertEqual(self.request("GET", "/api/releases", **headers).status, 403)
        self.server.catalog.results.assert_not_called()
