"""Bounded Box API transport. Only bare GET requests can follow a download redirect."""

import http.client
import re
from urllib.parse import urlencode, urlsplit

from fornivo.box_endpoints import API
from fornivo.scope import Blocked, require

DOWNLOAD_HOSTS = frozenset({"dl.boxcloud.com", "public.boxcloud.com"})
# These names are for safe error messages only. Never connect to an alternate
# host or expose an arbitrary Location header (it may contain a signed URL).
OTHER_BOX_HOSTS = {f"dl{i}.boxcloud.com" for i in range(2, 21)}


def is_download(host: str, path: str, token: str, form: dict | None) -> bool:
    return (
        host == API
        and bool(token)
        and form is None
        and re.fullmatch(r"/2\.0/files/[0-9]{1,32}/content\?version=[0-9]{1,32}", path)
        is not None
    )


def box_request(
    host: str, path: str, limit: int, *, token: str = "", form: dict | None = None
) -> bytes:
    require(
        host == API or (host in DOWNLOAD_HOSTS and not token and form is None),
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
        if response.status == 302 and is_download(host, path, token, form):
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
    try:
        redirect = urlsplit(location)
    except ValueError:
        raise Blocked("Invalid Box download link.") from None
    require(
        redirect.scheme == "https" and not redirect.fragment,
        "Box returned an unsupported link format.",
    )
    authority = redirect.netloc.lower()
    if authority in OTHER_BOX_HOSTS:
        raise Blocked(
            f"Box chose {authority}, which this pilot does not allow. Check local files instead."
        )
    host = authority.removesuffix(":443")
    require(
        host in DOWNLOAD_HOSTS,
        "Box returned an unapproved download host.",
    )
    require(
        redirect.path.startswith("/d/"),
        f"Box returned an unexpected download path on {host}.",
    )
    return box_request(
        host,
        redirect.path + ("?" + redirect.query if redirect.query else ""),
        limit,
    )
