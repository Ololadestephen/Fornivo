"""Box downloads and exports use separate clients with the same OAuth scope."""

import hashlib
import http.client
import json
import secrets
from dataclasses import dataclass, field
from urllib.parse import urlencode

from fornivo.box import box_id
from fornivo.box_endpoints import API, AUTH, UPLOAD
from fornivo.release import canonical, digest
from fornivo.scope import Blocked, require

FIELDS = "id,type,name,parent,owned_by,shared_link,has_collaborations"
MAX_REPLY = 2**19
UNAVAILABLE = (
    "Box could not complete this request. Check your permissions or try again."
)


@dataclass(frozen=True)
class App:
    client: str
    secret: str = field(repr=False)
    callback: str

    def authorize(self, state: str) -> str:
        query = urlencode(
            {
                "client_id": self.client,
                "redirect_uri": self.callback,
                "response_type": "code",
                "state": state,
                # Box requires this scope even when downloading an existing version.
                "scope": "root_readwrite",
            }
        )
        return AUTH + "?" + query

    def oauth(self, endpoint: str, **values: str) -> dict[str, object]:
        data = urlencode(
            dict(client_id=self.client, client_secret=self.secret, **values)
        )
        return exchange(
            API,
            endpoint,
            {"Content-Type": "application/x-www-form-urlencoded"},
            data.encode(),
            200,
        )

    def exchange_code(self, code: str) -> str:
        result = self.oauth(
            "/oauth2/token",
            grant_type="authorization_code",
            code=code,
            redirect_uri=self.callback,
        )
        token = result["access_token"]
        require(isinstance(token, str) and bool(token), UNAVAILABLE)
        return token

    def revoke(self, token: str) -> None:
        self.oauth("/oauth2/revoke", token=token)


def exchange(
    host: str, path: str, headers: dict[str, str], data: bytes | None, status: int
) -> dict[str, object]:
    """No redirects, proxy settings, provider errors or token-bearing logs."""
    require(
        host in (API, UPLOAD)
        and (
            (host == API and path.startswith(("/oauth2/", "/2.0/")))
            or (host == UPLOAD and path == "/api/2.0/files/content")
        ),
        UNAVAILABLE,
    )
    conn = http.client.HTTPSConnection(host, timeout=10)
    try:
        conn.request("GET" if data is None else "POST", path, data, headers)
        response = conn.getresponse()
        require(response.status == status, UNAVAILABLE)
        raw = response.read(MAX_REPLY + 1)
        require(len(raw) <= MAX_REPLY, UNAVAILABLE)
        return json.loads(raw) if raw else {}
    finally:
        conn.close()


def private(item: dict[str, object], owner: str) -> bool:
    return (
        item.get("owned_by", {}).get("id") == owner
        and item.get("shared_link", False) is None
        and item.get("has_collaborations") is False
    )


class Reader:
    """Folder metadata only. A reopen never gets the export client."""

    def __init__(self, token: str):
        self.token = token
        user = self.api("users/me?fields=id,name")
        self.owner = box_id(user["id"])
        self.name = user["name"]

    def headers(self) -> dict[str, str]:
        return {
            "Authorization": "Bearer " + self.token,
            "Content-Type": "application/json",
        }

    def api(self, route: str) -> dict[str, object]:
        return exchange(
            API,
            "/2.0/" + route,
            self.headers(),
            None,
            200,
        )

    def folder(self, key: str) -> str:
        if key == "0":
            return "All Files"
        row = self.api(f"folders/{box_id(key)}?fields={FIELDS}")
        require(
            row["id"] == key and row["type"] == "folder" and private(row, self.owner),
            "Choose a private folder you own.",
        )
        return row["name"]

    def folders(self, key: str, marker: str) -> dict[str, object]:
        name = self.folder(key)
        query = {"fields": FIELDS, "usemarker": "true", "limit": "100"}
        if marker:
            query["marker"] = marker
        page = self.api(f"folders/{key}/items?" + urlencode(query))
        return {
            "account": self.name,
            "name": name,
            "next": page.get("next_marker") or "",
            "folders": [
                {"id": box_id(row["id"]), "name": row["name"]}
                for row in page["entries"]
                if row["type"] == "folder" and private(row, self.owner)
            ],
        }


class Account(Reader):
    """Only the separate, approved export flow can create new objects."""

    def create_file(self, parent: str, filename: str, data: bytes) -> dict[str, str]:
        boundary = secrets.token_hex(24)
        attrs = json.dumps({"name": filename, "parent": {"id": parent}})
        prefix = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="attributes"\r\n\r\n{attrs}\r\n'
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
            "Content-Type: application/octet-stream\r\n\r\n"
        )
        body = prefix.encode() + data + f"\r\n--{boundary}--\r\n".encode()
        result = exchange(
            UPLOAD,
            "/api/2.0/files/content",
            {
                "Content-Type": "multipart/form-data; boundary=" + boundary,
                "Authorization": "Bearer " + self.token,
            },
            body,
            201,
        )
        (created,) = result["entries"]
        key = box_id(created["id"])
        pin = box_id(created["file_version"]["id"])
        row = self.api(f"files/{key}?fields={FIELDS},size,sha1,file_version")
        require(
            row["id"] == key
            and row["type"] == "file"
            and row["name"] == filename
            and row["parent"]["id"] == parent
            and private(row, self.owner)
            and row["size"] == len(data)
            and row["file_version"]["id"] == pin
            and row["sha1"] == hashlib.sha1(data, usedforsecurity=False).hexdigest(),
            "Box did not confirm the saved file.",
        )
        return {"id": key, "version": pin, "sha1": row["sha1"], "sha256": digest(data)}

    def save(
        self, parent: str, folder_name: str, files: dict[str, bytes]
    ) -> dict[str, object]:
        self.folder(parent)
        body = canonical({"name": folder_name, "parent": {"id": parent}})
        try:
            folder = box_id(
                exchange(API, "/2.0/folders", self.headers(), body, 201)["id"]
            )
            require(folder not in (parent, "0"), UNAVAILABLE)
            saved = {}
            for filename, data in files.items():
                self.check_destination(folder, folder_name, parent)
                saved[filename] = self.create_file(folder, filename, data)
            self.check_destination(folder, folder_name, parent)
            require(len({item["id"] for item in saved.values()}) == 3, UNAVAILABLE)
            return {"folder": folder, "files": saved}
        except (
            OSError,
            http.client.HTTPException,
            ValueError,
            KeyError,
            TypeError,
            AttributeError,
        ) as exc:
            raise Blocked(
                "Save incomplete. Check Box for a partial folder before trying again."
            ) from exc

    def check_destination(self, key: str, name: str, parent: str) -> None:
        row = self.api(f"folders/{key}?fields={FIELDS}")
        require(
            row["id"] == key
            and row["name"] == name
            and row["parent"]["id"] == parent
            and row["type"] == "folder"
            and private(row, self.owner),
            UNAVAILABLE,
        )
