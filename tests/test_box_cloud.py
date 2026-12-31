"""Direct-save transport tests with simulated Box responses. No network access."""

import hashlib
import json
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from fornivo.box_cloud import API, UPLOAD, Account, App, Reader, exchange
from fornivo.scope import Blocked


def item(key="5", name="release"):
    return {
        "id": key,
        "name": name,
        "type": "folder",
        "owned_by": {"id": "1"},
        "shared_link": None,
        "has_collaborations": False,
        "parent": {"id": "0"},
    }


class CloudTests(unittest.TestCase):
    def setUp(self):
        self.files = {
            "Verification.json": b"receipt",
            "Recipient instructions.txt": b"guide",
            "Fornivo-table.zip": b"zip",
        }
        self.rows = {}
        self.box = patch("fornivo.box_cloud.exchange", side_effect=self.reply).start()
        self.addCleanup(patch.stopall)
        self.account = Account("fake")
        self.bad_hash = False
        self.shared = False

    def reply(self, host, path, headers, data, status):
        self.assertEqual(status, 200 if data is None else 201)
        if host == UPLOAD:
            self.assertEqual(path, "/api/2.0/files/content")
            name = list(self.files)[len(self.rows)]
            raw = self.files[name]
            self.assertIn(f'filename="{name}"'.encode(), data)
            self.assertIn(b"\r\n\r\n" + raw + b"\r\n--", data)
            key = str(10 + len(self.rows))
            entry = {
                **item(key, name),
                "type": "file",
                "size": len(raw),
                "file_version": {"id": "34"},
                "parent": {"id": "5"},
                "sha1": "bad"
                if self.bad_hash
                else hashlib.sha1(raw, usedforsecurity=False).hexdigest(),
            }
            self.rows[key] = entry
            return {"entries": [entry]}
        self.assertEqual(host, API)
        if path.startswith("/2.0/users/me?"):
            return {"id": "1", "name": "Test"}
        if path.startswith("/2.0/folders/0/items?"):
            return {
                "entries": [
                    item(),
                    {**item(), "has_collaborations": True},
                    {**item(), "shared_link": {}},
                    {**item(), "type": "file"},
                ]
            }
        if path == "/2.0/folders":
            self.assertEqual(
                json.loads(data), {"name": "release", "parent": {"id": "0"}}
            )
            return {"id": "5"}
        if path.startswith("/2.0/folders/5?"):
            return {**item(), "has_collaborations": self.shared}
        if path.startswith("/2.0/files/"):
            return self.rows[path.split("/")[3].split("?")[0]]
        self.fail("Unexpected route")

    def test_verified_metadata_and_folder_filter(self):
        self.assertEqual(
            self.account.folders("0", "")["folders"], [{"id": "5", "name": "release"}]
        )
        result = self.account.save("0", "release", self.files)
        self.assertEqual(
            [f["id"] for f in result["files"].values()], ["10", "11", "12"]
        )
        self.assertTrue(all(f["version"] == "34" for f in result["files"].values()))

    def test_download_reader_has_no_box_write_methods(self):
        reader = Reader("fake")
        self.assertFalse(hasattr(reader, "create_file"))
        self.assertFalse(hasattr(reader, "save"))
        with self.assertRaises(TypeError):
            reader.api("folders", b"{}")
        self.assertTrue(all(call.args[3] is None for call in self.box.call_args_list))

    def test_bad_hash_stops_after_one_file(self):
        self.bad_hash = True
        with self.assertRaisesRegex(Blocked, "partial folder"):
            self.account.save("0", "release", self.files)
        self.assertEqual(len(self.rows), 1)

    def test_shared_or_invalid_target_blocks(self):
        self.shared = True
        for key in ("5", "0", "../other"):
            with self.assertRaises(Blocked):
                self.account.save(key, "release", self.files)
        self.assertFalse(self.rows)

    def test_login_and_no_unapproved_routes(self):
        app = App("public", "private", "https://example.org/box/callback")
        url = urlsplit(app.authorize("nonce"))
        self.assertEqual(url.hostname, "account.box.com")
        self.assertEqual(parse_qs(url.query)["scope"], ["root_readwrite"])
        self.assertEqual(parse_qs(url.query)["state"], ["nonce"])
        self.assertNotIn("private", repr(app) + url.query)
        for host, path in (
            ("untrusted.test", "/2.0/files"),
            (UPLOAD, "/api/2.0/files/1/content"),
        ):
            with self.assertRaises(Blocked):
                exchange(host, path, {}, b"", 201)

    @patch("fornivo.box_cloud.http.client.HTTPSConnection")
    def test_no_redirect_or_provider_error_disclosure(self, https):
        https.return_value.getresponse.return_value.status = 302
        with self.assertRaisesRegex(Blocked, "Box could not"):
            exchange(API, "/oauth2/token", {}, b"", 200)
        https.return_value.getresponse.return_value.read.assert_not_called()
        https.return_value.close.assert_called_once()
