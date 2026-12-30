"""Private desktop controller. Box credentials stay in this process only."""

import http.client
import json
import secrets
from time import monotonic
from urllib.parse import parse_qs, urlencode, urlsplit

from fornivo.box import Item, Page, box_id
from fornivo.opc import MAX_FILE
from fornivo.scope import Blocked, portable, require

API = "api.box.com"
AUTH = "https://account.box.com/api/oauth2/authorize"
FIELDS = "type,id,name,parent,file_version,etag,size,sha1"
MAX_JSON = 2**21
STATE_TTL = 600


def request(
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
        if (
            response.status == 302
            and host == API
            and path.startswith("/2.0/files/")
            and "/content?" in path
        ):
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
    return request(
        redirect.netloc,
        redirect.path + ("?" + redirect.query if redirect.query else ""),
        limit,
    )


def selectable(row: dict) -> bool:
    if row["type"] != "folder" and not (
        row["type"] == "file" and row["name"].lower().endswith(".xlsx")
    ):
        return False
    # A nonportable sibling must not make the entire user's Box root unusable.
    try:
        return "/" not in portable(row["name"])
    except Blocked:
        return False


def entry(row: dict) -> Item:
    return Item(
        box_id(row["id"]),
        box_id(row["parent"]["id"]),
        row["name"],
        row["type"],
        (row.get("file_version") or {}).get("id"),
        row.get("etag"),
        row.get("size"),
        row.get("sha1"),
    )


class PersonalBox:
    def __init__(self, token: str, expires: int, root: str = "0"):
        self._token = token
        self.deadline = monotonic() + expires
        self.root = box_id(root)
        self.account = box_id(json.loads(self.get("/users/me?fields=id"))["id"])

    def get(self, path: str, limit: int = MAX_JSON) -> bytes:
        require(
            monotonic() < self.deadline,
            "Box sign-in expired. Disconnect and reconnect.",
        )
        return request(API, "/2.0" + path, limit, token=self._token)

    def page(self, folder: str, cursor: str | None) -> Page:
        query = {"usemarker": "true", "limit": "100", "fields": FIELDS}
        if cursor:
            query["marker"] = cursor
        value = json.loads(
            self.get(f"/folders/{box_id(folder)}/items?" + urlencode(query))
        )
        return Page(
            tuple(entry(x) for x in value["entries"] if selectable(x)),
            value.get("next_marker"),
        )

    def metadata(self, file_id: str) -> Item:
        return entry(json.loads(self.get(f"/files/{box_id(file_id)}?fields=" + FIELDS)))

    def download(self, file_id: str, version: str, limit: int) -> bytes:
        require(0 < limit <= MAX_FILE, "Invalid workbook size")
        return self.get(
            f"/files/{box_id(file_id)}/content?version={box_id(version)}", limit
        )


class Login:
    def __init__(self, client: str, secret: str, callback: str):
        self.client = client
        self._secret = secret
        self.callback = callback
        self.pending = None

    @property
    def configured(self) -> bool:
        return bool(self.client and self._secret)

    def start(self, browser: str) -> str:
        require(self.configured, "Set up a read-only Box OAuth app first.")
        state = secrets.token_urlsafe(32)
        self.pending = (browser, state, monotonic() + STATE_TTL)
        return (
            AUTH
            + "?"
            + urlencode(
                {
                    "response_type": "code",
                    "scope": "root_readonly",
                    "redirect_uri": self.callback,
                    "client_id": self.client,
                    "state": state,
                }
            )
        )

    def complete(self, browser: str, query: str) -> PersonalBox:
        values = parse_qs(query, max_num_fields=8)
        require(self.pending is not None, "Start sign-in again")
        owner, state, deadline = self.pending
        require(
            browser == owner
            and monotonic() < deadline
            and values.get("state") == [state],
            "Box sign-in mismatch",
        )
        self.pending = None
        require(
            len(values.get("code", [])) == 1 and "error" not in values,
            "Box sign-in was cancelled",
        )
        grant = json.loads(
            request(
                API,
                "/oauth2/token",
                MAX_JSON,
                form={
                    "grant_type": "authorization_code",
                    "code": values["code"][0],
                    "client_id": self.client,
                    "client_secret": self._secret,
                    "redirect_uri": self.callback,
                },
            )
        )
        require(
            grant["token_type"].lower() == "bearer"
            and grant["access_token"]
            and grant["expires_in"] > 0,
            "Invalid Box grant",
        )
        return PersonalBox(grant["access_token"], grant["expires_in"])
