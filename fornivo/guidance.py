"""One short-lived question session per completed verification, independent of export."""

import http.client
import json
import secrets
import socket
import sqlite3
import sys
import time
from pathlib import Path
from threading import Lock

from fornivo.near import GOALS, OFFLINE, Meter, plan, validate_plan, validate_tools
from fornivo.release import canonical
from fornivo.scope import Blocked, require

KEY = Path("/etc/fornivo-near/inference.key")
METER = Path("/var/lib/fornivo-near/budget.sqlite")
LIMIT = 2048


class Planner:
    """The web process can request a plan but has no model key."""

    def __init__(self, sock: socket.socket):
        self.sock = sock
        self.sock.settimeout(20)
        self.reader = sock.makefile("rb")

    def __call__(self, state: str, question: str) -> list[str]:
        body = canonical([state, question])
        require(len(body) < LIMIT, OFFLINE)
        try:
            self.sock.sendall(body + b"\n")
            result = json.loads(self.reader.readline(LIMIT))
        except (OSError, ValueError):
            self.sock.close()
            return []
        validate = validate_tools if question in GOALS else validate_plan
        return validate(result, state) if result else []


def listen(sock: socket.socket, deadline: int) -> None:
    # A separate UID owns only the inference key and its budget. No network listener.
    key = KEY.read_text().strip()
    meter = Meter(METER)
    with sock, sock.makefile("rb") as reader:
        while True:
            line = reader.readline(LIMIT)
            if not line.endswith(b"\n"):
                return
            try:
                state, question = json.loads(line)
                topics = plan(key, meter, deadline, state, question)
                result = {"tools" if question in GOALS else "topics": topics}
            except (
                Blocked,
                OSError,
                ValueError,
                TypeError,
                LookupError,
                ArithmeticError,
                RuntimeError,
                sqlite3.Error,
                http.client.HTTPException,
            ):
                # Do not log provider errors, credentials or user-supplied questions.
                result = {}
            sock.sendall(canonical(result) + b"\n")


class Guidance:
    routes = ("/api/ask",)

    def __init__(self, origin: str, deadline: int, planner):
        self.origin, self.deadline, self.planner = origin, deadline, planner
        self.sessions: dict[str, tuple[str, float, int]] = {}
        self.lock = Lock()

    def issue(self, receipt: dict) -> str:
        state = {
            "REFRESH REQUIRED": "refresh",
            "VERIFIED ON TESTED ENGINE": "matched",
            "STRUCTURE VERIFIED": "table",
        }.get(receipt["result"]["readiness"])
        if not state:
            return ""
        now = time.time()
        with self.lock:
            self.sessions = {k: v for k, v in self.sessions.items() if v[1] > now}
            if len(self.sessions) >= 25:
                return ""
            ticket = secrets.token_urlsafe(32)
            self.sessions[ticket] = (state, min(now + 900, self.deadline), 2)
            return ticket

    def process(self, env: dict[str, str], data: bytes) -> dict[str, list[str] | int]:
        require(
            env.get("HTTP_ORIGIN") == self.origin
            and env.get("HTTP_X_APPROVE") == "ask-near"
            and len(data) <= 320,
            OFFLINE,
        )
        question = data.decode().strip()
        require(question and question.isprintable(), OFFLINE)
        ticket = env.get("HTTP_X_TICKET", "")
        with self.lock:
            state, expires, left = self.sessions.pop(ticket, ("", 0, 0))
            require(time.time() < expires and left > 0, OFFLINE)
            if left > 1:
                self.sessions[ticket] = (state, expires, left - 1)
        topics = self.planner(state, question)
        if question in GOALS:
            if topics:
                validate_tools({"tools": topics}, state)
            return {"tools": topics, "remaining": left - 1}
        return {"topics": topics, "remaining": left - 1}


if __name__ == "__main__":
    listen(socket.socket(fileno=int(sys.argv[1])), int(sys.argv[2]))
