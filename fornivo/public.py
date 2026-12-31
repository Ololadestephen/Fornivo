"""Account-free web service. Only the web Sprite may reach the two check services."""

import json
import secrets
import socket
import sys
import time
from datetime import UTC, datetime
from html import escape
from http.client import HTTPConnection
from pathlib import Path
from urllib.parse import quote, unquote

from fornivo.box_bridge import ROUTES, Channel
from fornivo.budget_sample import budget
from fornivo.guidance import Guidance, Planner
from fornivo.http_service import Service, serve
from fornivo.pilot import Pilot, Tickets, describe
from fornivo.release import canonical, digest
from fornivo.scope import Blocked, require
from fornivo.uploads import resolve
from gate0.fixture import package

MAX_METADATA = 4096
MAX_OBSERVATION = 512 * 1024
VISITOR_ATTEMPTS = 25
# The four launch checks are already in the persistent counter.
DEPLOYMENT_CHECKS = 4
ASSETS = {
    "agent/compare-plans.js": "text/javascript; charset=utf-8",
    "agent/probes.js": "text/javascript; charset=utf-8",
    "agent/quote-facts.js": "text/javascript; charset=utf-8",
    "agent/follow-up.js": "text/javascript; charset=utf-8",
    "agent/recovery.js": "text/javascript; charset=utf-8",
    "agent/journal.js": "text/javascript; charset=utf-8",
    "agent/workspace.js": "text/javascript; charset=utf-8",
    "agent/cases.js": "text/javascript; charset=utf-8",
    "agent/controller.js": "text/javascript; charset=utf-8",
    "agent/memory.js": "text/javascript; charset=utf-8",
    "agent/samples.js": "text/javascript; charset=utf-8",
    "agent/budget.js": "text/javascript; charset=utf-8",
    "agent/investigation.js": "text/javascript; charset=utf-8",
    "agent/history.js": "text/javascript; charset=utf-8",
    "agent/ask.js": "text/javascript; charset=utf-8",
    "agent/assessment.js": "text/javascript; charset=utf-8",
    "releases.html": "text/html; charset=utf-8",
    "releases.css": "text/css",
    "releases.js": "text/javascript; charset=utf-8",
    "box-reopen.js": "text/javascript; charset=utf-8",
    "release-view.js": "text/javascript; charset=utf-8",
    "receipt.js": "text/javascript; charset=utf-8",
    "comparison.js": "text/javascript; charset=utf-8",
    "budget.json": "application/json",
    "matched.json": "application/json",
    "demo.json": "application/json",
    "demo.html": "text/html; charset=utf-8",
    "demo.css": "text/css",
    "demo.js": "text/javascript",
    "home.html": "text/html; charset=utf-8",
    "home.css": "text/css",
    "missing.html": "text/html; charset=utf-8",
    "preview.png": "image/png",
    "pilot.html": "text/html; charset=utf-8",
    "site.css": "text/css",
    "type/newsreader.woff2": "font/woff2",
    "type/newsreader-italic.woff2": "font/woff2",
    "type/source-sans.woff2": "font/woff2",
    "type/newsreader-LICENSE.txt": "text/plain",
    "type/source-sans-LICENSE.txt": "text/plain",
    "pilot.css": "text/css",
    "pilot.js": "text/javascript",
    "box-direct.js": "text/javascript; charset=utf-8",
    "box-callback.js": "text/javascript; charset=utf-8",
    "box-callback.html": "text/html; charset=utf-8",
    "box-save.js": "text/javascript",
    "box-save.css": "text/css",
    "shared.js": "text/javascript",
    "mark.svg": "image/svg+xml",
    "inspection.svg": "image/svg+xml",
}


def pilot_tickets(path: Path, deadline: int) -> Tickets:
    return Tickets(path, VISITOR_ATTEMPTS + DEPLOYMENT_CHECKS, deadline)


def sample_archives(summary: bytes) -> dict[str, tuple[str, bytes]]:
    """Offer only synthetic ZIPs that match a recorded calculation payload."""
    cases = json.loads(summary)["cases"]
    downloads = {}
    for rate, path in ((3, "/demo/rate3.zip"), (4, "/example.zip")):
        job = resolve(package(rate), packed=True)
        archive = job.archive()
        pin = digest(archive)
        require(pin == cases[f"rate{rate}"]["zip"], "Sample archive changed")
        if rate == 3:
            require(pin == cases["replay"]["zip"], "Replay archive changed")
        downloads[path] = ("application/zip", archive)
    return downloads


def matched_archive(summary: bytes, receipt: bytes) -> bytes:
    """Rebuild the independently checked pair, never alter a visitor's files."""
    control = json.loads(summary)["cases"]["fresh"]
    record = json.loads(receipt)
    job = resolve(package(3, fresh=True), packed=True)
    m = job.manifest
    archive = job.archive()
    require(
        record["result"] == "VERIFIED ON TESTED ENGINE"
        and record["missing_source"] == "BLOCKED_MISSING_SOURCE"
        and control["status"] == "FRESH_CONTROL"
        and record["report_sha256"]
        == m.report.sha256
        == control["files"][m.report.path]
        and record["source_sha256"]
        == m.source.sha256
        == control["files"][m.source.path]
        and record["zip_sha256"] == digest(archive)
        and record["cells"]
        == [
            {
                "sheet": "Sheet1",
                "cell": "A1",
                "saved": "30",
                "on_open": "30",
                "after_refresh": "30",
            }
        ],
        "Matching sample changed",
    )
    return archive


def assets(tickets: Tickets, origin: str) -> dict[str, tuple[str, bytes]]:
    root = Path(__file__).with_name("web")
    static = {
        "/" + key: (mime, (root / key).read_bytes()) for key, mime in ASSETS.items()
    }
    cutoff = datetime.fromtimestamp(tickets.deadline, UTC)
    label = f"{cutoff.day} {cutoff:%B %Y at %H:%M UTC}"
    for route, template in (("/", "/home.html"), ("/workspace", "/pilot.html")):
        mime, page = static.pop(template)
        static[route] = (
            mime,
            page.replace(b"{{deadline}}", label.encode())
            .replace(b"{{limit}}", str(VISITOR_ATTEMPTS).encode())
            .replace(b"{{origin}}", escape(origin.rstrip("/")).encode()),
        )
    static["/box/callback"] = static.pop("/box-callback.html")
    static["/workspace/"] = static["/workspace"]
    static["/demo"] = static["/demo/"] = static.pop("/demo.html")
    static["/releases"] = static["/releases/"] = static.pop("/releases.html")
    static.update(sample_archives(static["/demo.json"][1]))
    static["/demo/matched.zip"] = (
        "application/zip",
        matched_archive(static["/demo.json"][1], static["/matched.json"][1]),
    )
    sample = budget()
    require(
        describe(sample) == json.loads(static["/budget.json"][1])["selection"],
        "Budget sample changed",
    )
    static["/demo/budget.zip"] = ("application/zip", sample.archive())
    return static


class Workers:
    def __init__(self, missing: str, replay: str):
        require(missing != replay, "Independent services required.")
        self.hosts = {"missing": missing, "replay": replay}

    def __call__(self, role: str, name: str, data: bytes) -> dict[str, object]:
        conn = HTTPConnection(self.hosts[role], timeout=75)
        try:
            conn.request(
                "POST",
                "/check",
                body=data,
                headers={
                    "Content-Type": "application/octet-stream",
                    "X-File": quote(name, safe=""),
                },
            )
            response = conn.getresponse()
            require(
                response.status == 200,
                "The private worker could not complete verification.",
            )
            raw = response.read(MAX_OBSERVATION + 1)
            require(len(raw) <= MAX_OBSERVATION, "Worker response too large.")
            result = json.loads(raw)
            require(result["role"] == role, "Wrong worker role.")
            return result["observation"]
        finally:
            conn.close()


class Web:
    routes = ("/api/review", "/api/verify", "/api/download")

    def __init__(
        self,
        origin: str,
        pilot: Pilot,
        pause: Path | None = None,
        controller: Channel | None = None,
        guidance: Guidance | None = None,
    ):
        self.controller = controller
        self.guidance = guidance
        self.origin, self.pilot, self.pause = origin, pilot, pause

    def process(self, env: dict[str, str], data: bytes) -> dict[str, object] | bytes:
        require(env.get("HTTP_ORIGIN") == self.origin, "Open the original workspace.")
        if env["PATH_INFO"] == "/api/verify" and self.pause and self.pause.exists():
            raise Blocked(
                "Verification is paused for maintenance. Try again shortly. No attempt was used."
            )
        header = env["HTTP_X_FILES"]
        require(len(header) <= MAX_METADATA, "Upload names too long.")
        entries = json.loads(unquote(header, errors="strict"))
        result = self.pilot.handle(
            env["PATH_INFO"].split("/")[-1],
            entries,
            data,
            env.get("HTTP_X_TICKET", ""),
            env.get("HTTP_X_APPROVE", ""),
        )

        if self.guidance and env["PATH_INFO"] == "/api/verify":
            result["question_ticket"] = self.guidance.issue(result["receipt"])
        if self.controller and env["PATH_INFO"] == "/api/verify":
            result["box_ticket"] = self.pilot.tickets.issue(
                digest(canonical(result["delivery"])), "box"
            )
        return result


class BoxRoutes:
    routes = ROUTES

    def __init__(self, web: Web):
        self.web = web

    def process(self, env: dict[str, str], data: bytes):
        require(
            env.get("HTTP_ORIGIN") == self.web.origin, "Open the original workspace."
        )
        action = env["PATH_INFO"].split("/")[-1]
        approval = env.get("HTTP_X_APPROVE", "")
        require(
            len(approval) < 128 and len(env["HTTP_X_TICKET"]) <= 64,
            "Invalid Box request.",
        )
        if action != "save":
            require(len(data) <= 256 * 1024, "Box request too large.")
        if action.startswith("read-"):
            require(len(data) <= MAX_METADATA, "Box request too large.")
            start = action == "read-begin"
            if start:
                require(
                    time.time() < self.web.pilot.tickets.deadline,
                    "The pilot has ended.",
                )
            ticket = secrets.token_urlsafe(32) if start else env["HTTP_X_TICKET"]
            require(len(ticket) == 43, "Reconnect to Box.")
            key = "read:" + digest(ticket.encode())
            result = self.web.controller.dispatch_box(action, key, approval, data)
            return {**result, "ticket": ticket} if start else result
        scope = digest(canonical(json.loads(data))) if action == "begin" else None
        key = self.web.pilot.tickets.box_grant(
            env["HTTP_X_TICKET"], scope, consume=action == "save"
        )
        return self.web.controller.dispatch_box(action, key, approval, data)


class WorkspaceService(Service):
    def route(self, env):
        if env["REQUEST_METHOD"] == "GET" and env["PATH_INFO"] == "/api/availability":
            web = self.handler
            tickets = web.pilot.tickets
            remaining = min(VISITOR_ATTEMPTS, tickets.remaining())
            if time.time() >= tickets.deadline:
                state = "ended"
            elif not remaining:
                state = "exhausted"
            elif web.pause and web.pause.exists():
                state = "paused"
            else:
                state = "open"
            return (
                200,
                "application/json",
                canonical({"state": state, "remaining": remaining}),
            )
        return super().route(env)


def application(web: Web):
    pages = assets(web.pilot.tickets, web.origin)
    missing = pages.pop("/missing.html")
    main = WorkspaceService(web, pages, missing=missing)
    routes = {}
    if web.controller:
        cloud = Service(BoxRoutes(web))
        routes.update(dict.fromkeys(ROUTES, cloud))
    if web.guidance:
        routes.update(dict.fromkeys(web.guidance.routes, Service(web.guidance)))
    if not routes:
        return main

    def dispatch(env, start):
        return routes.get(env["PATH_INFO"], main)(env, start)

    return dispatch


if __name__ == "__main__":
    origin, missing, replay, bridge, deadline, *channel = sys.argv[1:]
    controller = Channel(socket.socket(fileno=int(channel[0]))) if channel else None
    tickets = pilot_tickets(Path("usage.sqlite"), int(deadline))
    pilot = Pilot(tickets, Workers(missing, replay), bridge)
    guidance = (
        Guidance(origin, int(deadline), Planner(socket.socket(fileno=int(channel[1]))))
        if len(channel) > 1
        else None
    )
    serve(
        application(
            Web(
                origin,
                pilot,
                Path("/opt/fornivo/.verification-paused"),
                controller,
                guidance,
            )
        ),
        8080,
    )
