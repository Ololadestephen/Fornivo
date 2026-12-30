import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fornivo.audit import audit, checked_index
from fornivo.release import digest
from fornivo.scope import Blocked


class OfflineAuditTest(unittest.TestCase):
    def test_changed_file_and_unsafe_path(self):
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            (folder / "record.json").write_bytes(b"{}")
            for name in ("record.json", "../record.json"):
                data = json.dumps({"sha256": {name: digest(b"changed")}}).encode()
                (folder / "index.json").write_bytes(data)
                with self.assertRaisesRegex(Blocked, "Changed"):
                    checked_index(folder, digest(data))

    @patch(
        "fornivo.sprites.Fly.call", side_effect=AssertionError("Unexpected cloud call")
    )
    def test_wrong_ledger_requires_no_provider(self, call):
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            data = b'{"sha256":{}}'
            (folder / "index.json").write_bytes(data)
            (folder / "private.sqlite").write_bytes(b"wrong")
            with self.assertRaisesRegex(Blocked, "ledger"):
                audit(folder, folder, digest(data), "0" * 64)
            call.assert_not_called()
