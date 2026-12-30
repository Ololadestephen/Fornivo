"""Loopback-only UI. Live operator workspace or explicit historical replay."""

import argparse
import json
import logging
import os
import secrets
import sqlite3
from http import HTTPStatus
from http.client import HTTPException
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from urllib.parse import unquote

from fornivo.box_oauth import Login
from fornivo.catalog import Catalog
from fornivo.desk import Desk, find_cli
from fornivo.scope import Blocked, require
from fornivo.uploads import MAX_UPLOAD

MAX_REVIEW_BYTES = 4 * 1024
ASSETS = Path(__file__).with_name("web")
ROUTES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/live.js": ("live.js", "text/javascript; charset=utf-8"),
    "/upload.js": ("upload.js", "text/javascript; charset=utf-8"),
    "/views.js": ("views.js", "text/javascript; charset=utf-8"),
    "/box-save.js": ("box-save.js", "text/javascript; charset=utf-8"),
    "/box-save.css": ("box-save.css", "text/css; charset=utf-8"),
    "/shared.js": ("shared.js", "text/javascript; charset=utf-8"),
    "/live.css": ("live.css", "text/css; charset=utf-8"),
    "/app.css": ("app.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/art.svg": ("art.svg", "image/svg+xml"),
    "/mark.svg": ("mark.svg", "image/svg+xml"),
}
CSP = "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"


class LocalServer(ThreadingHTTPServer):
    def __init__(
        self,
        config: Path | None,
        port: int,
        *,
        allow_run: bool = False,
        root: Path = Path(".evidence/workspace"),
    ):
        self.catalog = Catalog.load(config) if config else None
        self.exports = config.parent / "exports" if config else None
        self.lock = Lock()
        super().__init__(("127.0.0.1", port), Workspace)
        self.host = f"127.0.0.1:{self.server_port}"
        login = Login(
            os.environ.pop("FORNIVO_BOX_CLIENT_ID", ""),
            os.environ.pop("FORNIVO_BOX_CLIENT_SECRET", ""),
            f"http://{self.host}/box/callback",
        )
        self.desk = Desk(root, login, find_cli() if allow_run else None)

    def handle_error(self, request, client_address):
        logging.getLogger(__name__).warning("Local request interrupted")


class Workspace(BaseHTTPRequestHandler):
    server: LocalServer

    def log_message(self, *args):
        # Do not log paths, provider errors or request data.
        logging.getLogger(__name__).debug("Local HTTP request processed")

    def browser(self) -> str:
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        name = f"fornivo_{self.server.server_port}"
        return cookie[name].value if name in cookie else ""

    def callback(self) -> None:
        target = "/"
        try:
            with self.server.lock:
                self.server.desk.connect(self.browser(), self.path.partition("?")[2])
        except (
            ValueError,
            KeyError,
            TypeError,
            AttributeError,
            OSError,
            HTTPException,
        ):
            target = "/#signin-failed"
        self.send_response(303)
        self.send_header("Location", target)
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def send_data(
        self,
        data: bytes,
        media: str,
        code: int = 200,
        *,
        filename: str = "Fornivo-Report-refresh-required.zip",
    ) -> None:
        self.send_response(code)
        if self.path == "/" and self.server.catalog is None and not self.browser():
            self.send_header(
                "Set-Cookie",
                f"fornivo_{self.server.server_port}={secrets.token_urlsafe(32)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax",
            )
        self.send_header("Content-Type", media)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if media == "application/zip":
            self.send_header(
                "Content-Disposition",
                f'attachment; filename="{filename}"',
            )
        self.end_headers()
        self.wfile.write(data)

    def respond(self, value: dict, code: int = 200) -> None:
        self.send_data(
            json.dumps(value, allow_nan=False).encode(), "application/json", code
        )

    def allowed(self) -> bool:
        return (
            self.headers.get("Host") == self.server.host
            and (
                self.headers.get("Sec-Fetch-Site", "none") in ("same-origin", "none")
                or (
                    self.command == "GET"
                    and self.path == "/"
                    and self.headers.get("Sec-Fetch-Dest") == "document"
                )
            )
            and self.headers.get("Origin", "http://" + self.server.host)
            == "http://" + self.server.host
        )

    def do_GET(self) -> None:
        if (
            self.server.catalog is None
            and self.path.startswith("/box/callback?")
            and self.headers.get("Host") == self.server.host
            and self.browser()
        ):
            self.callback()
        elif not self.allowed():
            self.respond({"error": "Private workspace"}, HTTPStatus.FORBIDDEN)
        elif self.path in ROUTES:
            filename, kind = ROUTES[self.path]
            if self.path == "/" and self.server.catalog is None:
                filename = "live.html"
            self.send_data((ASSETS / filename).read_bytes(), kind)
        elif self.path == "/api/releases" and self.server.catalog is not None:
            self.action(False)
        else:
            self.respond({"error": "Page unavailable"}, HTTPStatus.NOT_FOUND)

    def do_POST(self) -> None:
        upload = self.path == "/api/upload" and self.server.catalog is None
        expected = "/api/export" if self.server.catalog else "/api/live"
        if (
            not self.allowed()
            or (not upload and self.path != expected)
            or self.headers.get("Origin") != "http://" + self.server.host
            or self.headers.get("Content-Type")
            != ("application/octet-stream" if upload else "application/json")
            or self.headers.get("Transfer-Encoding")
            or len(self.headers.get_all("Content-Length", [])) != 1
        ):
            self.respond({"error": "Private workspace"}, HTTPStatus.FORBIDDEN)
            return
        self.action(True)

    def upload(self, size: int) -> None:
        browser = self.browser()
        require(bool(browser), "Reload this private workspace.")
        require(
            0 < size <= MAX_UPLOAD,
            "Choose a ZIP with two workbooks of up to 8 MiB each.",
        )
        encoded = self.headers.get("X-Fornivo-Files", "")
        require(0 < len(encoded) <= MAX_REVIEW_BYTES, "Invalid upload description.")
        entries = json.loads(unquote(encoded, errors="strict"))
        self.connection.settimeout(15)
        with self.server.lock:
            body = self.rfile.read(size)
            require(len(body) == size, "Incomplete upload.")
            result = self.server.desk.review_upload(browser, entries, body)
        self.respond(result)

    def action(self, export: bool) -> None:
        try:
            if not export:
                self.respond(self.server.catalog.results())
                return
            size = int(self.headers.get("Content-Length", 0))
            if self.path == "/api/upload":
                self.upload(size)
                return
            require(0 < size <= MAX_REVIEW_BYTES, "Invalid review request.")
            self.connection.settimeout(5)
            request = json.loads(self.rfile.read(size))
            require(isinstance(request, dict), "Invalid review request.")
            with self.server.lock:
                if self.server.catalog is None:
                    require(bool(self.browser()), "Reload this private workspace.")
                    result = self.server.desk.action(self.browser(), request)
                    if isinstance(result, bytes):
                        name = (
                            "Fornivo-refresh-required.zip"
                            if request["refresh"]
                            else "Fornivo-verified.zip"
                        )
                        self.send_data(result, "application/zip", filename=name)
                    else:
                        self.respond(result)
                    return
                archive = self.server.catalog.export(request, self.server.exports)
                self.send_data(archive.read_bytes(), "application/zip")
        except Blocked as error:
            self.respond({"error": str(error)}, 409)
        except (
            OSError,
            ValueError,
            TypeError,
            AttributeError,
            KeyError,
            RecursionError,
            sqlite3.Error,
            HTTPException,
        ):
            self.respond(
                {
                    "error": "Could not read these files. Check the selection and try again."
                },
                409,
            )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, help="Open recorded evidence only")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument(
        "--allow-one-run",
        action="store_true",
        help="Enable a single separately confirmed Fly run",
    )
    args = parser.parse_args()
    if args.config and not args.config.is_file():
        parser.error(
            "Choose a local workspace configuration with --config. See README.md."
        )
    with LocalServer(args.config, args.port, allow_run=args.allow_one_run) as server:
        print("Fornivo workspace at http://" + server.host, flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            return


if __name__ == "__main__":
    main()
