"""Mock Fly transport for lifecycle failures. Never contact a provider."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fornivo.fresh import new_run, resource, runtime
from fornivo.scope import Blocked
from fornivo.sprites import DENY


class FreshTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.fly = new_run(Path(__file__), self.root, approved=True)

    def test_explicit_authority_and_roles(self):
        with self.assertRaises(Blocked):
            new_run(Path(__file__), self.root, approved=1)
        with self.assertRaises(Blocked):
            self.fly.occupants("controller")
        self.assertEqual(self.fly.occupants("template"), [])
        self.assertEqual(self.fly.occupants("replay"), ["template"])
        with (
            patch.object(
                self.fly,
                "get",
                return_value={
                    "connections": [
                        {"provider": "box", "access_policy": {"allow_all": True}}
                    ]
                },
            ),
            self.assertRaises(Blocked),
        ):
            self.fly.connection()
        scoped = new_run(Path(__file__), self.root, approved=True, fixture_pin="pinned")
        self.assertEqual(scoped.occupants("missing"), ["controller", "template"])

    def test_failure_record_before_retiring_only_this_run(self):
        def provision(role):
            self.fly.record(role + "-intent", {})
            self.fly.record(role + "-created", {"id": "mock"})
            raise Blocked("Install failed")

        def retire(role):
            self.assertEqual(self.fly.read(role + "-failure")["stage"], role)

        with (
            patch.object(self.fly, "provision", side_effect=provision),
            patch.object(self.fly, "retire", side_effect=retire) as cleanup,
        ):
            for message in ["Install failed", "already dispatched"]:
                with (
                    self.assertRaisesRegex(Blocked, message),
                    resource(self.fly, "template"),
                ):
                    self.fail()
            cleanup.assert_called_once_with("template")

    def test_no_credential_code_in_fork(self):
        data = runtime()
        self.assertIn("fornivo/calculate.py", data)
        self.assertIn("defusedxml/ElementTree.py", data)
        self.assertNotIn("gate0/box_probe.py", data)
        self.assertNotIn("fornivo/box_oauth.py", data)
        self.assertNotIn("fornivo/sprites.py", data)
        self.assertEqual(DENY["rules"], [{"domain": "*", "action": "deny"}])
