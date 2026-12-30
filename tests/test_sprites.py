"""Mock CLI boundaries only."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fornivo.scope import Blocked
from fornivo.sprites import LIMITS, Fly, check_limit


class BrokerTest(unittest.TestCase):
    def setUp(self):
        t = TemporaryDirectory()
        self.addCleanup(t.cleanup)
        folder = Path(t.name) / "fornivo-m2-01234567"
        folder.mkdir()
        self.fly = Fly(Path(__file__), folder)

    def test_budget_slots_and_duplicate_dispatch(self):
        self.assertEqual(sum(LIMITS.values()), 34)
        with (
            patch.object(self.fly, "inventory", return_value={"unrelated": "id"}),
            patch.object(self.fly, "get"),
            patch.object(self.fly, "billing"),
            patch.object(self.fly, "connection"),
            self.assertRaises(Blocked),
        ):
            self.fly.preflight("controller")
        self.fly.record("controller-intent", {})
        with self.assertRaisesRegex(Blocked, "Duplicate"):
            self.fly.provision("controller")
        with self.assertRaises(Blocked):
            self.fly.name("other")

    def test_no_deletion_of_replacements_or_unrecorded_workers(self):
        name = self.fly.name("rate4")
        self.fly.record("rate4-created", {"id": "first", "name": name})
        with (
            patch.object(self.fly, "call") as cli,
            patch.object(
                self.fly,
                "get",
                return_value={"id": "second", "name": name, "backend": "sprites_2"},
            ) as get,
        ):
            with self.assertRaises(Blocked):
                self.fly.retire("rate4")
            get.return_value["id"] = "first"
            with self.assertRaises(Blocked):
                self.fly.retire("rate4")
            cli.assert_not_called()

    def test_provider_detail_requires_private_capped_worker(self):
        info = {
            "spend_limit": {"amount_cents": 4, "reached": False},
            "config": {"ephemeral_disk": True},
            "url_settings": {"auth": "sprite"},
            "secret_env_names": [],
        }
        check_limit(info, "rate4")
        for field in [
            {"spend_limit": {"amount_cents": 40, "reached": False}},
            {"url_settings": {"auth": "public"}},
            {"secret_env_names": ["credential"]},
            {"config": {"ephemeral_disk": False}},
        ]:
            with self.assertRaises(Blocked):
                check_limit({**info, **field}, "rate4")
