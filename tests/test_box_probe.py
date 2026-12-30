import base64
import unittest
from unittest.mock import Mock, patch

from gate0.box_probe import Controller, execute, numeric
from gate0.fixture import SOURCE, package


class BoxGuardsTest(unittest.TestCase):
    def test_invalid_id_blocks_path_injection(self):
        for value in ("", "0/items", "../1", "１", "1?version=1"):
            with self.assertRaises(ValueError):
                numeric(value)

    def test_no_upload_when_either_file_is_unapproved(self):
        controller = Mock()
        fields = {
            name: base64.b64encode(data).decode() for name, data in package(4).items()
        }
        with self.assertRaisesRegex(ValueError, "Unexpected staging"):
            execute(controller, dict(action="stage", folder="1", inputs="2", **fields))
        controller.upload.assert_not_called()

    def test_source_drift_stops_new_version(self):
        controller = Mock()
        controller.metadata.return_value = {"version": "2"}
        request = {
            "action": "rate4",
            "folder": "1",
            "inputs": "2",
            "report": "3",
            "source": "4",
            "before": {"version": "1"},
            SOURCE: base64.b64encode(package(4)[SOURCE]).decode(),
        }
        with self.assertRaisesRegex(ValueError, "Source changed"):
            execute(controller, request)
        controller.upload.assert_not_called()

    @patch("gate0.box_probe.subprocess.check_output")
    def test_non_controller_grant_rejected(self, lookup):
        lookup.return_value = b'{"match":"connected","connector":{"id":"1","provider_account_id":"box_1","access_policy":{"allow_all":true}}}'
        with self.assertRaisesRegex(ValueError, "Policy drift"):
            Controller(
                {
                    "connection": "1",
                    "account": "box_1",
                    "policy": {
                        "allow_all": True,
                        "sprite_labels": ["fornivo-controller"],
                    },
                }
            )

    @patch("gate0.box_probe.subprocess.check_output")
    def test_restricted_worker_cannot_access_box(self, lookup):
        lookup.return_value = b'{"match":"restricted"}'
        with self.assertRaisesRegex(ValueError, "Connector denied"):
            Controller({})
