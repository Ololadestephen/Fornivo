"""Mocked HTTPS only. No Box account is contacted by these tests."""

import json
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

from fornivo.box_oauth import API, Login, PersonalBox, selectable
from fornivo.box_transfer import box_request as request
from fornivo.box_transfer import follow_download
from fornivo.scope import Blocked


class OAuthTests(unittest.TestCase):
    def test_nonportable_siblings_are_not_selectable(self):
        for name in (".temporary", "a/b", "..", "a#b", "C:"):
            self.assertFalse(selectable({"type": "folder", "name": name}))
        self.assertTrue(selectable({"type": "file", "name": "May 2026.xlsx"}))

    def setUp(self):
        self.login = Login("client", "private", "http://127.0.0.1:8765/box/callback")
        url = self.login.start("browser")
        args = parse_qs(urlsplit(url).query)
        self.assertEqual(args["scope"], ["root_readonly"])
        self.assertNotIn("private", url)
        self.query = "code=once&state=" + args["state"][0]

    @patch("fornivo.box_oauth.request")
    def test_mock_login_is_single_use_and_browser_bound(self, send):
        for browser, query in (
            ("other", self.query),
            ("browser", self.query + "x"),
            ("browser", self.query + "&state=more"),
        ):
            with self.assertRaises(Blocked):
                self.login.complete(browser, query)
        send.assert_not_called()
        send.side_effect = [
            b'{"access_token":"test","token_type":"bearer","expires_in":3600}',
            b'{"id":"123"}',
        ]
        reader = self.login.complete("browser", self.query)
        self.assertEqual(reader.account, "123")
        with self.assertRaises(Blocked):
            self.login.complete("browser", self.query)

    @patch("fornivo.box_oauth.request")
    def test_mock_cancelled_or_expired_authorization_never_exchanges_a_code(self, send):
        with (
            patch("fornivo.box_oauth.monotonic", return_value=float("inf")),
            self.assertRaises(Blocked),
        ):
            self.login.complete("browser", self.query)
        with self.assertRaises(Blocked):
            self.login.complete("browser", self.query + "&error=access_denied")
        with self.assertRaises(Blocked):
            self.login.complete("browser", self.query)
        send.assert_not_called()

    @patch("fornivo.box_oauth.request")
    def test_expired_box_session_makes_no_further_requests(self, send):
        send.return_value = b'{"id":"123"}'
        reader = PersonalBox("test", 60)
        with (
            patch("fornivo.box_oauth.monotonic", return_value=float("inf")),
            self.assertRaises(Blocked),
        ):
            reader.download("1", "2", 16)
        self.assertEqual(send.call_count, 1)

    @patch("fornivo.box_oauth.request")
    def test_mock_box_pagination_and_pin(self, send):
        item = {
            "type": "file",
            "id": "6",
            "file_version": {"id": "8"},
            "name": "One.xlsx",
            "parent": {"id": "0"},
        }
        send.side_effect = [
            b'{"id":"12"}',
            json.dumps({"entries": [item], "next_marker": "a&b"}),
            json.dumps(item),
            b"data",
        ]
        reader = PersonalBox("test", 300)
        page = reader.page("0", "x&y")
        self.assertIn("marker=x%26y", send.call_args.args[1])
        self.assertEqual(page.items[0], reader.metadata("6"))
        self.assertEqual(reader.download("6", "8", 4), b"data")
        self.assertEqual(send.call_args.args[1], "/2.0/files/6/content?version=8")

    @patch("fornivo.box_transfer.box_request")
    def test_download_redirect_bounds_and_redaction(self, send):
        for link, reason in (
            ("https://dl8.boxcloud.com/d/secret", "dl8.boxcloud.com"),
            (
                "https://public.boxcloud.com.invalid/d/secret",
                "unapproved download host",
            ),
            ("https://public.boxcloud.com:80/d/secret", "unapproved download host"),
            ("https://public.boxcloud.com/secret", "unexpected download path"),
            ("https://dl.boxcloud.com/other/secret", "unexpected download path"),
            ("https://dl.boxcloud.com:8080/d/secret", "unapproved download host"),
            ("https://user:secret@dl.boxcloud.com/d/1", "unapproved download host"),
            ("https://dl.boxcloud.com/d/1#secret", "unsupported link format"),
            ("http://dl.boxcloud.com/d/secret", "unsupported link format"),
            ("https://secret.other.invalid/d/1", "unapproved download host"),
            ("https://[secret", "Invalid Box download"),
        ):
            with self.assertRaisesRegex(Blocked, reason) as exc:
                follow_download(link, 10)
            self.assertNotIn("secret", str(exc.exception))
        send.assert_not_called()
        follow_download("https://DL.boxcloud.com:443/d/one?two=3", 10)
        send.assert_called_once_with("dl.boxcloud.com", "/d/one?two=3", 10)

    @patch("fornivo.box_transfer.http.client.HTTPSConnection")
    def test_only_an_authenticated_pinned_get_can_follow_a_redirect(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 302
        path = "/2.0/files/1/content?version=2"
        for target, token, form in (
            (path, "", None),
            (path, "test", {"field": "value"}),
            (path + "&other=3", "test", None),
            ("/2.0/files/1/content?", "test", None),
            ("/2.0/files/1/other/content?version=2", "test", None),
            ("/2.0/files/1/content?version=latest", "test", None),
        ):
            with self.subTest(target=target), self.assertRaises(Blocked):
                request(API, target, 10, token=token, form=form)
        response.getheader.assert_not_called()

    @patch("fornivo.box_transfer.http.client.HTTPSConnection")
    def test_box_public_download_is_a_single_bare_get(self, connection):
        host = "public.boxcloud.com"
        for options in ({"token": "test"}, {"form": {"data": "test"}}, {"form": {}}):
            with self.assertRaises(Blocked):
                request(host, "/d/one", 10, **options)
        connection.assert_not_called()
        first, second = Mock(), Mock()
        connection.side_effect = [first, second]
        first.getresponse.return_value.status = 302
        first.getresponse.return_value.getheader.return_value = (
            "https://public.boxcloud.com/d/one?two=3"
        )
        second.getresponse.return_value.status = 302
        with self.assertRaises(Blocked):
            request(API, "/2.0/files/1/content?version=2", 10, token="test")
        connection.assert_called_with(host, timeout=20)
        second.request.assert_called_once_with("GET", "/d/one?two=3", None, {})
        second.getresponse.return_value.getheader.assert_not_called()

    @patch("fornivo.box_transfer.http.client.HTTPSConnection")
    def test_mock_redirect_never_forwards_authorization(self, connection):
        first, second = Mock(), Mock()
        connection.side_effect = [first, first, second]
        res = first.getresponse.return_value
        res.status = 302
        res.getheader.side_effect = [
            "https://dl.boxcloud.com.other.invalid/d/1",
            "https://dl.boxcloud.com/d/1",
        ]
        second.getresponse.return_value.status = 200
        second.getresponse.return_value.read.return_value = b"x"
        path = "/2.0/files/1/content?version=2"
        with self.assertRaises(Blocked):
            request(API, path, 10, token="test")
        self.assertEqual(request(API, path, 10, token="test"), b"x")
        self.assertEqual(second.request.call_args.args[-1], {})
