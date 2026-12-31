"""Mocked inference only. No Fly, Box or NEAR requests."""

import json
import sqlite3
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fornivo.near import (
    MODEL,
    Meter,
    check_prices,
    plan,
    request_body,
    validate_plan,
    validate_tools,
)
from fornivo.scope import Blocked


class Planning(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.meter = Meter(Path(temp.name) / "meter.db")
        self.meter.initialize()

    def test_investigation_plans_are_minimized_and_cannot_request_privileged_actions(
        self,
    ):
        messages = json.loads(request_body("refresh", "@plan/explain"))["messages"]
        self.assertEqual(
            json.loads(messages[-1]["content"]),
            {"goal": "explain", "result": "refresh"},
        )
        for tools in [
            ["run_verification"],
            ["save_to_box"],
            ["draft_recipient_note", "inspect_control"],
            ["check_delivery", "check_delivery"],
            ["inspect_control"],
            [{}],
            ["PASS"],
            [],
        ]:
            with self.subTest(tools=tools), self.assertRaises(Blocked):
                validate_tools({"tools": tools}, "table")
        with self.assertRaises(Blocked):
            validate_tools({"tools": ["compare_versions"], "status": "PASS"}, "matched")
        tools = ["trace_discrepancy", "inspect_control", "draft_recipient_note"]
        self.assertEqual(validate_tools({"tools": tools}, "refresh"), tools)

    def test_untrusted_output_never_becomes_prose_or_approval(self):
        for value in (
            {"topics": ["PASS"]},
            {"topics": ["draft", "impact"]},
            {"topics": ["versions", "draft"]},
            {"topics": ["draft", "draft"]},
            {"topics": ["next", {"draft": "made up"}]},
            {"topics": ["recipient"], "approval": True},
            {"topics": ["scope", "impact"]},
            {"topics": []},
            {"topics": ["impact", "impact"]},
            {"topics": ["cells"]},
            {"topics": ["missing"]},
            ["privacy"],
        ):
            with self.subTest(value=value), self.assertRaises(Blocked):
                validate_plan(value, "table")
        for q in ("", "a" * 321, "line\nbreak"):
            with self.assertRaises(Blocked):
                request_body("matched", q)

    @patch("fornivo.near.fetch")
    def test_no_dispatch_at_unexpected_price_or_after_deadline(self, fetch):
        fetch.return_value = (
            {
                "data": [
                    {
                        "id": MODEL,
                        "pricing": {
                            "prompt": "0.0001",
                            "completion": "0",
                            "request": "0",
                        },
                    }
                ]
            },
            "",
        )
        with self.assertRaises(Blocked):
            plan("mock", self.meter, 0, "matched", "test")
        fetch.assert_not_called()
        with self.assertRaises(Blocked):
            check_prices()
        fetch.assert_called_once_with("/v1/models")

    @patch("fornivo.near.check_prices")
    @patch("fornivo.near.fetch")
    def test_mock_usage_and_failed_request_charged_to_same_limit(self, fetch, prices):
        result = {
            "usage": {"prompt_tokens": 220, "completion_tokens": 15},
            "choices": [
                {
                    "finish_reason": "stop",
                    "message": {"content": '{"topics":["impact","recipient"]}'},
                }
            ],
        }
        fetch.side_effect = [TimeoutError(), (result, "mock-request")]
        args = (
            "mock",
            self.meter,
            int(time.time() + 120),
            "refresh",
            "How should I send it?",
        )
        with self.assertRaises(TimeoutError):
            plan(*args)
        self.assertEqual(plan(*args), ["impact", "recipient"])
        body = json.loads(fetch.call_args.args[1])
        self.assertEqual(
            set(json.loads(body["messages"][1]["content"])), {"result", "question"}
        )
        self.assertEqual(body["max_tokens"], 96)
        with closing(self.meter.connect()) as db:
            self.assertEqual(
                db.execute(
                    "SELECT input,output,request FROM calls ORDER BY id"
                ).fetchall(),
                [(None, None, None), (220, 15, "mock-request")],
            )

    def test_atomic_cap_across_restarts(self):
        def attempt(_):
            try:
                Meter(self.meter.path).reserve()
                return 1
            except Blocked:
                return 0

        with ThreadPoolExecutor(max_workers=5) as pool:
            self.assertEqual(sum(pool.map(attempt, range(58))), 50)
        self.meter.initialize()
        with self.assertRaises(Blocked):
            self.meter.reserve()

    def test_model_can_request_a_local_note_or_investigation_but_never_write_one(self):
        for state in ("table", "refresh", "matched"):
            for topics in (
                ["draft"],
                ["impact", "next"],
                ["next", "draft"],
                ["next", "impact", "draft"],
            ):
                self.assertEqual(validate_plan({"topics": topics}, state), topics)
            with self.assertRaises(Blocked):
                validate_plan({"topics": ["draft"], "body": "Send immediately."}, state)
            request_body(state, "What should I do next?")

    def test_missing_meter_fails_closed(self):
        with self.assertRaises(sqlite3.OperationalError):
            Meter(self.meter.path.with_name("absent.db")).reserve()
