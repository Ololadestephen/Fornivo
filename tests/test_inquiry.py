"""Mock provider, real grant and response validation."""

import json
import unittest
from unittest.mock import Mock

from fornivo.guidance import Guidance
from fornivo.inquiry import choices, validate_choice
from fornivo.near import request_body
from fornivo.scope import Blocked


class InquiryTests(unittest.TestCase):
    def setUp(self):
        self.model = Mock(side_effect=["versions", "source", "supplier"])
        self.agent = Guidance("https://example.org", 4102444800, self.model)
        self.env = {
            "HTTP_ORIGIN": self.agent.origin,
            "HTTP_X_APPROVE": "investigate-near",
            "PATH_INFO": "/api/investigate",
        }
        self.issue("REFRESH REQUIRED")
        self.frame = {
            "goal": "Did our supplier raise the rate?",
            "limit": True,
            "history": True,
            "observations": [],
        }

    def issue(self, status):
        self.env["HTTP_X_TICKET"] = self.agent.issue({"result": {"readiness": status}})

    def ask(self, **patch):
        return self.agent.process(
            self.env, json.dumps({**self.frame, **patch}).encode()
        )

    def test_chain_binds_goal_and_expected_tool_once(self):
        self.assertEqual(self.ask(), {"action": "versions"})
        for patch in [
            {},
            {"observations": ["missing:same"]},
            {"observations": ["versions:up"], "goal": "change"},
        ]:
            with self.assertRaises(Blocked):
                self.ask(**patch)
        self.assertEqual(self.ask(observations=["versions:up"]), {"action": "source"})
        with self.assertRaises(Blocked):
            self.ask(observations=["versions:down", "source:changed"])
        self.assertEqual(
            self.ask(observations=["versions:up", "source:changed"]),
            {"action": "supplier"},
        )
        with self.assertRaises(Blocked):
            self.ask()
        self.assertEqual(self.model.call_count, 3)
        self.assertFalse(self.agent.sessions)

    def test_only_flags_and_typed_goal_not_arbitrary_metadata(self):
        msg = json.loads(request_body("refresh", self.frame))["messages"][1]
        self.assertEqual(
            set(json.loads(msg["content"])),
            {"result", "goal", "observations", "available"},
        )
        for patch in [
            {"limit": 5},
            {"goal": "x" * 161},
            {"path": "private"},
            {"observations": ["source:15"]},
            {"observations": ["versions:up"] * 2},
            {"observations": ["missing:same"] * 3},
        ]:
            with self.assertRaises(Blocked):
                request_body("refresh", {**self.frame, **patch})
        for value in [
            {"action": "client"},
            {"action": "supplier"},
            {"action": "approve"},
            {"action": "source", "pass": True},
        ]:
            with self.assertRaises(Blocked):
                validate_choice(value, self.frame)
        self.assertEqual(
            set(
                choices(
                    {**self.frame, "observations": ["source:changed", "ceiling:over"]}
                )
            ),
            {"supplier", "client", "stop"},
        )

    def test_expired_intermediate_steps_cannot_consume_calls(self):
        self.ask()
        with (
            unittest.mock.patch("fornivo.guidance.time.time", return_value=4102444801),
            self.assertRaises(Blocked),
        ):
            self.ask(observations=["versions:up"])
        self.model.assert_called_once()

    def test_separate_consent_and_question_exclusion(self):
        for key in ["HTTP_X_APPROVE", "HTTP_ORIGIN", "HTTP_X_TICKET"]:
            with self.assertRaises(Blocked):
                self.agent.process(
                    {**self.env, key: "x"}, json.dumps(self.frame).encode()
                )
        self.issue("STRUCTURE VERIFIED")
        with self.assertRaises(Blocked):
            self.ask()
        self.issue("VERIFIED ON TESTED ENGINE")
        self.model.assert_not_called()
        self.agent.process(
            {**self.env, "PATH_INFO": "/api/ask", "HTTP_X_APPROVE": "ask-near"},
            b"Explain",
        )
        with self.assertRaises(Blocked):
            self.ask()

    def test_final_round_has_only_supported_recoveries(self):
        frame = {**self.frame, "observations": ["missing:stale", "impact:single"]}
        messages = json.loads(request_body("refresh", frame))["messages"]
        self.assertEqual(
            json.loads(messages[1]["content"])["available"], ["recipient", "stop"]
        )
        self.assertIn("recipient =", messages[0]["content"])
        for other in ["supplier =", "client =", "missing tests", "history ="]:
            self.assertNotIn(other, messages[0]["content"])
        with self.assertRaises(Blocked):
            validate_choice({"action": "impact"}, frame)

    def test_bad_provider_result_closes_grant(self):
        self.model.side_effect = ["export"]
        with self.assertRaises(Blocked):
            self.ask()
        with self.assertRaises(Blocked):
            self.ask()
        self.model.assert_called_once()
