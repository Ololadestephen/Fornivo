"""Mocked isolation records and tamper tests. No live receipt is issued."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock

from fornivo.acceptance import check_isolation, control_index, deliver
from fornivo.scope import Blocked
from fornivo.sprites import DENY


class AcceptanceTest(unittest.TestCase):
    def test_deny_incomplete_or_unsafe_isolation(self):
        access = {
            "connected": 0,
            "service_grants": 0,
            "network": DENY,
            "credential_vars": False,
            "box": "restricted",
            "dns": {"api.box.com": -3, "example.org": -3},
        }
        trace = {
            "secret_env_count": 0,
            "slots_occupied": 3,
            "depth": 1,
            "template_ref_match": True,
            "ephemeral_disk": True,
        }
        check_isolation({"isolation": access}, trace)
        for change in (
            {"box": "connected"},
            {"credential_vars": True},
            {"dns": {}},
            {"network": {}},
            {"service_grants": 1},
        ):
            with self.assertRaises(Blocked):
                check_isolation({"isolation": {**access, **change}}, trace)
        for change in (
            {"slots_occupied": 4},
            {"template_ref_match": False},
            {"depth": 2},
            {"secret_env_count": 1},
        ):
            with self.assertRaises(Blocked):
                check_isolation({"isolation": access}, {**trace, **change})

    def test_wrong_index_pin_stops_before_provider_access(self):
        with TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "index.json").write_text("{}")
            fly = Mock(folder=folder)
            fly.read.return_value = {"gate0_index": "0" * 64}
            with self.assertRaisesRegex(Blocked, "trust anchor"):
                control_index(fly, folder)
            with self.assertRaisesRegex(Blocked, "index drift"):
                deliver(fly, folder, "0" * 64)
            fly.execute.assert_not_called()
            fly.connection.assert_not_called()
