"""One short-lived question session per completed verification, independent of export."""

import http.client
import json
import secrets
import socket
import sqlite3
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from threading import Lock

from fornivo.inquiry import OUTCOMES, choices, validate_choice
from fornivo.near import GOALS, OFFLINE, Meter, plan, validate_plan, validate_tools
from fornivo.release import canonical, digest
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

    def __call__(self, state: str, question: str | dict) -> list[str] | str:
        body = canonical([state, question])
        require(len(body) < LIMIT, OFFLINE)
        try:
            self.sock.sendall(body + b"\n")
            result = json.loads(self.reader.readline(LIMIT))
        except (OSError, ValueError):
            self.sock.close()
            return []
        if isinstance(question, dict):
            return validate_choice(result, question) if result else ""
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
                if isinstance(question, dict):
                    result = {"action": topics}
                else:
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


@dataclass(frozen=True)
class Grant:
    state: str
    expires: float
    questions: int = 2
    continuation: str = ""


def signature(frame: dict, action: str) -> str:
    return digest(canonical([frame, action]))


class Guidance:
    routes = ("/api/ask", "/api/investigate")

    def __init__(self, origin: str, deadline: int, planner):
        self.origin, self.deadline, self.planner = origin, deadline, planner
        self.sessions: dict[str, Grant] = {}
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
            self.sessions = {k: v for k, v in self.sessions.items() if v.expires > now}
            if len(self.sessions) >= 25:
                return ""
            ticket = secrets.token_urlsafe(32)
            self.sessions[ticket] = Grant(state, min(now + 900, self.deadline))
            return ticket

    def investigate(self, ticket: str, data: bytes) -> dict[str, str]:
        require(len(data) <= 640, OFFLINE)
        frame = json.loads(data)
        choices(frame)
        observations = frame["observations"]
        with self.lock:
            grant = self.sessions.get(ticket)
            require(
                grant and time.time() < grant.expires and grant.state != "table",
                OFFLINE,
            )
            if observations:
                previous = {**frame, "observations": observations[:-1]}
                require(
                    signature(previous, observations[-1].split(":")[0])
                    == grant.continuation,
                    OFFLINE,
                )
            else:
                require(grant.questions == 2, OFFLINE)
            # Consume before dispatch. Failure ends this chain without a retry.
            del self.sessions[ticket]
        action = self.planner(grant.state, frame)
        validate_choice({"action": action}, frame)
        if action in OUTCOMES:
            with self.lock:
                self.sessions[ticket] = Grant(
                    grant.state, grant.expires, 0, signature(frame, action)
                )
        return {"action": action}

    def process(
        self, env: dict[str, str], data: bytes
    ) -> dict[str, str | list[str] | int]:
        if env.get("PATH_INFO") == "/api/investigate":
            require(
                env.get("HTTP_ORIGIN") == self.origin
                and env.get("HTTP_X_APPROVE") == "investigate-near",
                OFFLINE,
            )
            return self.investigate(env.get("HTTP_X_TICKET", ""), data)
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
            grant = self.sessions.get(ticket)
            require(
                grant and time.time() < grant.expires and grant.questions > 0, OFFLINE
            )
            state, expires, left = grant.state, grant.expires, grant.questions
            del self.sessions[ticket]
            if left > 1:
                self.sessions[ticket] = Grant(state, expires, left - 1)
        topics = self.planner(state, question)
        if question in GOALS:
            if topics:
                validate_tools({"tools": topics}, state)
            return {"tools": topics, "remaining": left - 1}
        return {"topics": topics, "remaining": left - 1}


if __name__ == "__main__":
    listen(socket.socket(fileno=int(sys.argv[1])), int(sys.argv[2]))
