"""Small, bounded WSGI surface shared by the web app and private workers."""

import sqlite3
import subprocess
import threading
import zipfile
from http import HTTPStatus
from http.client import HTTPException

from fornivo.release import canonical
from fornivo.scope import Blocked, require

MAX_BODY = 4 * 1024 * 1024 + 65536
SECURITY = [
    (
        "Content-Security-Policy",
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    ),
    ("Referrer-Policy", "no-referrer"),
    ("Cache-Control", "no-store"),
    ("X-Content-Type-Options", "nosniff"),
    ("X-Frame-Options", "DENY"),
    ("Cross-Origin-Resource-Policy", "same-origin"),
]


class Service:
    def __init__(self, handler, assets=None):
        self.handler = handler
        self.assets = assets or {}
        self.lock = threading.Lock()

    def route(self, env):
        path = env["PATH_INFO"]
        if env["REQUEST_METHOD"] == "GET" and path in self.assets:
            mime, data = self.assets[path]
            return 200, mime, data
        if env["REQUEST_METHOD"] != "POST" or path not in self.handler.routes:
            return 404, "text/plain", b"Not found"
        if not self.lock.acquire(blocking=False):
            return (
                429,
                "application/json",
                canonical({"error": "The verifier is busy. Please try again shortly."}),
            )
        try:
            require(
                env.get("CONTENT_TYPE") == "application/octet-stream",
                "Use the file picker.",
            )
            size = int(env.get("CONTENT_LENGTH") or 0)
            require(0 < size <= MAX_BODY, "Choose a smaller upload.")
            data = env["wsgi.input"].read(size)
            require(len(data) == size, "Incomplete transfer.")
            result = self.handler.process(env, data)
            if isinstance(result, bytes):
                return 200, "application/zip", result
            return 200, "application/json", canonical(result)
        finally:
            self.lock.release()

    def __call__(self, env, start_response):
        try:
            code, mime, data = self.route(env)
        except Blocked as exc:
            code, mime, data = (
                422,
                "application/json",
                canonical({"error": str(exc)[:250]}),
            )
        except (ValueError, TypeError, KeyError, IndexError, RecursionError):
            code, mime, data = (
                400,
                "application/json",
                canonical({"error": "Invalid request or unsupported file."}),
            )
        except (
            OSError,
            HTTPException,
            RuntimeError,
            subprocess.SubprocessError,
            sqlite3.Error,
            zipfile.BadZipFile,
        ):
            code, mime, data = (
                503,
                "application/json",
                canonical(
                    {"error": "Verification unavailable. No export was approved."}
                ),
            )
        headers = [
            ("Content-Type", mime),
            ("Content-Length", str(len(data))),
            *SECURITY,
        ]
        if mime == "application/zip":
            headers.append(
                ("Content-Disposition", 'attachment; filename="Fornivo.zip"')
            )
        start_response(f"{code} {HTTPStatus(code).phrase}", headers)
        return [data]


def serve(app, port):
    from waitress import serve as run

    run(
        app,
        host="0.0.0.0",
        port=port,
        threads=3,
        connection_limit=12,
        max_request_body_size=MAX_BODY + 1,
        max_request_header_size=16384,
        inbuf_overflow=MAX_BODY + 1,
        outbuf_overflow=MAX_BODY + 1,
        channel_timeout=90,
        expose_tracebacks=False,
        clear_untrusted_proxy_headers=True,
    )
