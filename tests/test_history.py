import unittest
from copy import deepcopy

from gate0.fixture import REPORT, SOURCE
from gate0.history import compare


class HistoryTest(unittest.TestCase):
    def setUp(self):
        self.pinned = {
            name: {
                "id": str(index),
                "parent": "123",
                "version": "1",
                "size": 23,
                "sha256": "a" * 64,
            }
            for index, name in enumerate([REPORT, SOURCE], 1)
        }

    def test_change_is_historical_and_does_not_modify_previous_pin(self):
        prior = deepcopy(self.pinned)
        for key, new in [
            ("version", "2"),
            ("sha256", "b" * 64),
            ("id", "456"),
            ("parent", "567"),
            ("size", 24),
        ]:
            current = deepcopy(self.pinned)
            current[SOURCE][key] = new
            result = compare(self.pinned, current)
            self.assertEqual((result.status, result.changed), ("OUTDATED", (SOURCE,)))
        self.assertEqual(self.pinned, prior)
        self.assertEqual(compare(self.pinned, prior).status, "CURRENT")

    def test_unavailable_incomplete_or_missing(self):
        self.assertEqual(compare(self.pinned, None).status, "UNKNOWN")
        self.assertEqual(
            compare(self.pinned, {REPORT: self.pinned[REPORT]}).status, "BLOCKED"
        )
        current = deepcopy(self.pinned)
        del current[REPORT]["version"]
        self.assertEqual(compare(self.pinned, current).status, "UNKNOWN")
