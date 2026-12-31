"""No live providers. Check the socket boundary, grants and expiry."""

import socket
import unittest
from threading import Thread
from unittest.mock import Mock, patch

from fornivo.guidance import Guidance, Planner, listen
from fornivo.scope import Blocked


class GuidanceTests(unittest.TestCase):
    def setUp(self):
        self.model = Mock(return_value=["impact"])
        self.agent = Guidance("https://example.org", 4102444800, self.model)
        token = self.agent.issue(
            {
                "result": {"readiness": "REFRESH REQUIRED"},
                "selection": {"files": ["private"]},
            }
        )
        self.env = {
            "HTTP_ORIGIN": self.agent.origin,
            "HTTP_X_TICKET": token,
            "HTTP_X_APPROVE": "ask-near",
        }

    def test_optional_tool_plan_shares_question_quota(self):
        self.model.return_value = ["trace_discrepancy"]
        result = self.agent.process(self.env, b"@plan/safe")
        self.assertEqual(result, {"tools": ["trace_discrepancy"], "remaining": 1})
        self.model.assert_called_once_with("refresh", "@plan/safe")
        self.model.return_value = ["impact"]
        self.assertEqual(self.agent.process(self.env, b"Why?")["remaining"], 0)
        with self.assertRaises(Blocked):
            self.agent.process(self.env, b"@plan/safe")

    def test_bad_requests_do_not_reach_the_model(self):
        for overrides in [
            {"HTTP_ORIGIN": "null"},
            {"HTTP_X_APPROVE": "export"},
            {"HTTP_X_TICKET": "wrong"},
        ]:
            with self.assertRaises(Blocked):
                self.agent.process({**self.env, **overrides}, b"Why?")
        for raw in [b" ", b"test\nnow", b"x" * 321]:
            with self.assertRaises(Blocked):
                self.agent.process(self.env, raw)
        with (
            patch("fornivo.guidance.time.time", return_value=4102444801),
            self.assertRaises(Blocked),
        ):
            self.agent.process(self.env, b"Why?")
        self.model.assert_not_called()

    def test_no_workbook_context_and_grant_limit(self):
        for i in (1, 0):
            result = self.agent.process(self.env, b"Which cells?")
            self.assertEqual(result, {"topics": ["impact"], "remaining": i})
            self.model.assert_called_with("refresh", "Which cells?")
        with self.assertRaises(Blocked):
            self.agent.process(self.env, b"Why?")
        self.assertFalse(self.agent.issue({"result": {"readiness": "BLOCKED"}}))

    @patch("fornivo.guidance.KEY")
    @patch(
        "fornivo.guidance.plan",
        side_effect=[ValueError("provider error"), ["recipient"]],
    )
    def test_socket_fallback_and_recovery(self, plan, key):
        client, child = socket.socketpair()
        thread = Thread(target=listen, args=(child, 4102444800), daemon=True)
        thread.start()
        with client:
            planner = Planner(client)
            with planner.reader:
                self.assertEqual(planner("table", "Explain"), [])
                self.assertEqual(planner("table", "What next?"), ["recipient"])
        thread.join(1)
        self.assertFalse(thread.is_alive())
