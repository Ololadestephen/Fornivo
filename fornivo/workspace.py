"""Loopback-only UI. No remote transport, arbitrary paths or user file uploads."""

import argparse
import json
import logging
import sqlite3
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock

from fornivo.catalog import Catalog
from fornivo.scope import Blocked, require

MAX_REVIEW_BYTES = 4 * 1024
ASSETS = Path(__file__).with_name("web")
ROUTES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.css": ("app.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/art.svg": ("art.svg", "image/svg+xml"),
    "/mark.svg": ("mark.svg", "image/svg+xml"),
}
CSP = "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"


class LocalServer(ThreadingHTTPServer):
    def __init__(self, config: Path, port: int):
        self.catalog = Catalog.load(config)
        self.exports = config.parent / "exports"
        self.lock = Lock()
        super().__init__(("127.0.0.1", port), Workspace)
        self.host = f"127.0.0.1:{self.server_port}"


class Workspace(BaseHTTPRequestHandler):
    server: LocalServer

    def log_message(self, *args):
        # Do not log paths, provider errors or request data.
        logging.getLogger(__name__).debug("Local HTTP request processed")

    def send_data(self, data: bytes, media: str, code: int = 200) -> None:
        self.send_response(code)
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
                'attachment; filename="Fornivo-Report-refresh-required.zip"',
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
        if not self.allowed():
            self.respond({"error": "Private workspace"}, HTTPStatus.FORBIDDEN)
        elif self.path in ROUTES:
            filename, kind = ROUTES[self.path]
            self.send_data((ASSETS / filename).read_bytes(), kind)
        elif self.path == "/api/releases":
            self.action(False)
        else:
            self.respond({"error": "Page unavailable"}, HTTPStatus.NOT_FOUND)

    def do_POST(self) -> None:
        if (
            not self.allowed()
            or self.path != "/api/export"
            or self.headers.get("Origin") != "http://" + self.server.host
            or self.headers.get("Content-Type") != "application/json"
        ):
            self.respond({"error": "Private workspace"}, HTTPStatus.FORBIDDEN)
            return
        self.action(True)

    def action(self, export: bool) -> None:
        try:
            if not export:
                self.respond(self.server.catalog.results())
                return
            size = int(self.headers.get("Content-Length", 0))
            require(0 < size <= MAX_REVIEW_BYTES, "Invalid review request.")
            self.connection.settimeout(5)
            request = json.loads(self.rfile.read(size))
            require(isinstance(request, dict), "Invalid review request.")
            with self.server.lock:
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
        ):
            self.respond(
                {
                    "error": "Unable to validate these local files. Check the snapshot and evidence folder."
                },
                409,
            )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--config", type=Path, default=Path(".evidence/m3/workspace.json")
    )
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    if not args.config.is_file():
        parser.error(
            "Choose a local workspace configuration with --config. See README.md."
        )
    with LocalServer(args.config, args.port) as server:
        print("Fornivo workspace at http://" + server.host, flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            return


if __name__ == "__main__":
    main()
