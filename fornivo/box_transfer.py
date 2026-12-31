"""Bounded Box API transport. Only bare GET requests can follow a download redirect."""

import http.client
from urllib.parse import urlencode, urlsplit

from fornivo.box_endpoints import API
from fornivo.scope import Blocked, require


def is_download(host: str, path: str) -> bool:
    return host == API and path.startswith("/2.0/files/") and "/content?" in path


def box_request(
    host: str, path: str, limit: int, *, token: str = "", form: dict | None = None
) -> bytes:
    require(
        host in {API, "dl.boxcloud.com"} and (host == API or not (token or form)),
        "Invalid Box endpoint",
    )
    headers = {"Authorization": "Bearer " + token} if token else {}
    if form:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    conn = http.client.HTTPSConnection(host, timeout=20)
    try:
        conn.request(
            "POST" if form else "GET", path, urlencode(form) if form else None, headers
        )
        response = conn.getresponse()
        if response.status == 302 and is_download(host, path):
            return follow_download(response.getheader("Location", ""), limit)
        if response.status == 401:
            raise Blocked("Box sign-in expired. Disconnect and reconnect.")
        require(
            response.status == 200,
            "Box could not complete the request. Check permissions or try again.",
        )
        body = response.read(limit + 1)
        require(len(body) <= limit, "Box response exceeded the size limit")
        return body
    finally:
        conn.close()


def follow_download(location: str, limit: int) -> bytes:
    redirect = urlsplit(location)
    require(
        redirect.scheme == "https"
        and redirect.netloc == "dl.boxcloud.com"
        and redirect.path.startswith("/d/")
        and not redirect.fragment,
        "Untrusted Box download redirect",
    )
    return box_request(
        redirect.netloc,
        redirect.path + ("?" + redirect.query if redirect.query else ""),
        limit,
    )
