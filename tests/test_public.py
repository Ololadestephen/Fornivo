import json
import unittest
from io import BytesIO
from unittest.mock import Mock
from urllib.parse import quote

from fornivo.http_service import MAX_BODY, MAX_REQUESTS, Service
from fornivo.public import Web, Workers
from fornivo.scope import Blocked
from fornivo.worker_api import Worker


class WebTest(unittest.TestCase):
    def setUp(self):
        self.pilot = Mock()
        self.app = Service(
            Web("https://example.org", self.pilot), {"/": ("text/html", b"ok")}
        )
        self.env = {
            "PATH_INFO": "/api/review",
            "REQUEST_METHOD": "POST",
            "HTTP_ORIGIN": "https://example.org",
            "CONTENT_TYPE": "application/octet-stream",
            "CONTENT_LENGTH": "3",
            "HTTP_X_FILES": quote('[{"name":"a.csv","size":3}]'),
        }

    def request(self, **options):
        status = Mock()
        body = self.app({**self.env, "wsgi.input": BytesIO(b"a,b"), **options}, status)[
            0
        ]
        code, headers = status.call_args.args
        self.assertEqual(dict(headers)["Cache-Control"], "no-store")
        return int(code[:3]), body

    def test_no_other_routes(self):
        for path in (
            "/api/history",
            "/api/box",
            "/api/run",
            "/api/verify/",
            "/../usage.sqlite",
            "/live.js",
        ):
            self.assertEqual(self.request(PATH_INFO=path)[0], 404)
        self.assertEqual(self.request(HTTP_ORIGIN="null")[0], 422)
        self.assertEqual(self.request(CONTENT_LENGTH=str(MAX_BODY + 1))[0], 422)
        self.assertEqual(
            self.request(REQUEST_METHOD="GET", PATH_INFO="/"), (200, b"ok")
        )
        self.pilot.handle.assert_not_called()

    def test_html_error_keeps_404_and_leaves_api_errors_plain(self):
        self.app = Service(
            self.app.handler, {"/missing.html": ("text/html", b"Go home")}
        )
        for path in ("/missing.html", "/unknown"):
            self.assertEqual(
                self.request(REQUEST_METHOD="GET", PATH_INFO=path), (404, b"Go home")
            )
        self.assertEqual(
            self.request(REQUEST_METHOD="GET", PATH_INFO="/api/history"),
            (404, b"Not found"),
        )

    def test_request_rate_limit_precedes_file_parsing(self):
        for _ in range(MAX_REQUESTS):
            self.assertEqual(self.request(HTTP_ORIGIN="null")[0], 422)
        self.assertEqual(self.request()[0], 429)
        self.pilot.handle.assert_not_called()

    def test_busy_and_errors(self):
        with self.app.lock:
            self.assertEqual(self.request()[0], 429)
        self.pilot.handle.side_effect = RuntimeError("private")
        status, data = self.request()
        self.assertEqual(status, 503)
        self.assertNotIn(b"private", data)

    def test_worker_routes(self):
        with self.assertRaises(Blocked):
            Workers("same", "same")
        with self.assertRaises(Blocked):
            Worker("web")
        self.app = Service(Worker("missing"))
        code, data = self.request(PATH_INFO="/check", HTTP_X_FILE="a.csv")
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(data)["observation"]["table"]["columns"], 2)
