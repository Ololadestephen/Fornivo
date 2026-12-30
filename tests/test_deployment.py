"""Deployment boundary tests using a mock broker."""

import unittest
from unittest.mock import Mock

from fornivo.deployment import files, grants, isolation
from fornivo.scope import Blocked
from fornivo.sprites import DENY


class IsolationTests(unittest.TestCase):
    def setUp(self):
        self.fly = Mock()
        self.fly.read.return_value = {"id": "test"}
        self.fly.name.return_value = "worker"
        self.info = {
            "id": "test",
            "discovery": {"service_grants_truncated": False},
            "connectors": [{"allowed": False}],
            "service_grants": {"source": [], "target": []},
        }
        self.fly.command.return_value = self.info
        self.fly.get.return_value = DENY

    def test_no_controller_or_workspace_in_worker_runtime(self):
        paths = files(False)
        self.assertIn("gate0/CalcProbe.java", paths)
        self.assertNotIn("gate0/box_probe.py", paths)
        self.assertTrue(
            all(n.startswith("gate0/") and n.endswith((".py", ".java")) for n in paths)
        )
        self.assertIn("fornivo/live_box.py", files(True))

    def test_fail_closed_before_payload(self):
        self.fly.get.return_value = {"rules": []}
        with self.assertRaises(Blocked):
            isolation(self.fly, "missing")
        self.fly.execute.assert_not_called()
        self.info["connectors"][0]["allowed"] = True
        with self.assertRaises(Blocked):
            grants(self.fly, "rate4")

    def test_mock_dns_success_or_partial_grant_list_blocks(self):
        self.fly.execute.return_value = b'{"box":"restricted","credential_vars":false,"dns":{"api.box.com":0,"example.org":-3}}'
        with self.assertRaises(Blocked):
            isolation(self.fly, "missing")
        self.info["discovery"]["service_grants_truncated"] = True
        with self.assertRaises(Blocked):
            grants(self.fly, "template")
