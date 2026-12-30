"""In-memory connector and mocked verification. Never uploads to Box."""

import hashlib
import json
import unittest
from unittest.mock import Mock, patch

from fornivo.box_save import CREATE, UPLOAD, release_files, save
from fornivo.delivery import Delivery
from fornivo.live_box import PinnedBox
from fornivo.release import canonical, digest, prepare
from fornivo.scope import Blocked
from gate0.fixture import REPORT, package


class SaveTests(unittest.TestCase):
    def setUp(self):
        self.job = {
            "folder": "1",
            "inputs": "2",
            "pins": {},
            "report_path": REPORT,
            "checked": "test",
        }
        self.contents = {}
        self.items = {}
        for i, (name, data) in enumerate(package(4).items()):
            key = str(3 + i)
            self.contents[key] = data
            self.items[key] = {
                "parent": str(i + 1),
                "id": key,
                "version": "7",
                "etag": "0",
                "size": len(data),
                "sha1": hashlib.sha1(data, usedforsecurity=False).hexdigest(),
            }
            self.job["pins"][name] = {**self.items[key], "sha256": digest(data)}
        self.posts = []
        self.events = []
        self.box = Mock(statuses=[])
        self.box.request.side_effect = self.request
        self.box.metadata.side_effect = lambda key, name, parent: self.items[key].copy()
        candidate = prepare(PinnedBox(self.box, self.job), "1", REPORT)
        m = candidate.manifest
        self.job["proof"] = {"manifest": m.identity}
        self.delivery = Delivery(
            "Fornivo-refresh-required.zip", m.archive_sha256, "{}", "REFRESH REQUIRED"
        )
        mock = patch("fornivo.box_save.workbook_documents", return_value=self.delivery)
        mock.start()
        self.addCleanup(mock.stop)
        self.job["approval"], self.expected = release_files(
            m, candidate.archive(), self.job["proof"], "test"
        )

    def request(self, path, body=None, content_type=None, **kwargs):
        if body is None:
            key = path.split("/")[3]
            self.assertEqual(path, f"/2.0/files/{key}/content?version=7")
            return self.contents[key]
        self.posts.append(path)
        if path == CREATE:
            self.assertEqual(json.loads(body)["parent"], {"id": "0"})
            return canonical({"id": "5"})
        self.assertEqual(path, UPLOAD)
        name = list(self.expected)[len(self.posts) - 2]
        self.assertIn(f'filename="{name}"'.encode(), body)
        self.assertIn(b'"parent": {"id": "5"}', body)
        key = str(5 + len(self.posts))
        data = self.expected[name]
        self.assertIn(b"\r\n\r\n" + data + b"\r\n--", body)
        self.contents[key] = data
        self.items[key] = {"id": key, "version": "7", "size": len(data)}
        return canonical({"entries": [{"name": name, "id": key}]})

    def run_save(self):
        return save(self.box, self.job, self.events.append)

    def test_create_only_with_pinned_readback(self):
        receipt = self.run_save()
        self.assertEqual(self.posts, [CREATE, UPLOAD, UPLOAD, UPLOAD])
        self.assertEqual(len(self.events), 4)
        self.assertEqual(
            {k: v["sha256"] for k, v in receipt["files"].items()},
            self.job["approval"]["sha256"],
        )
        checks = [
            call.args
            for call in self.box.verify_folder.call_args_list
            if call.args[0] == "5"
        ]
        self.assertEqual(checks, [("5", self.job["approval"]["folder"], "0")] * 4)

    def test_wrong_consent_drift_or_unrelated_proof_prevents_writes(self):
        for key, value in (("approval", {}), ("proof", {"manifest": "old"})):
            with patch.dict(self.job, {key: value}), self.assertRaises(Blocked):
                self.run_save()
        self.items["4"]["version"] = "8"
        with self.assertRaises(Blocked):
            self.run_save()
        self.assertEqual(self.posts, [])

    def test_collision_never_falls_back_to_update(self):
        def conflict(path, *args, **kwargs):
            if path == CREATE:
                raise ValueError("Conflict")
            return self.request(path, *args, **kwargs)

        self.box.request.side_effect = conflict
        with self.assertRaisesRegex(ValueError, "Conflict"):
            self.run_save()
        self.assertEqual(self.posts, [])

    def test_corrupt_output_stops_with_partial_receipt(self):
        def corrupt(path, *args, **kwargs):
            if path.startswith("/2.0/files/7/"):
                return b"changed"
            return self.request(path, *args, **kwargs)

        self.box.request.side_effect = corrupt
        with self.assertRaisesRegex(Blocked, "Saved bytes differ"):
            self.run_save()
        self.assertEqual(self.posts, [CREATE, UPLOAD])
        self.assertEqual(len(self.events), 2)
