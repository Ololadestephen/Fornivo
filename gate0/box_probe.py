"""Manual Gate 0 only. Run on the trusted controller with a pinned connection."""

import base64
import hashlib
import http.client
import json
import subprocess
import sys
from urllib.parse import urlsplit
from uuid import uuid4

from gate0.fixture import REPORT, SOURCE, package

MAX_RESPONSE = 65536
FOLDER = "Fornivo Gate 0"
FIELDS = "id,name,parent,etag,file_version,size,sha1,shared_link,owned_by"


def require(ok: bool, reason: str) -> None:
    if not ok:
        raise ValueError(reason)


def numeric(value: str) -> str:
    require(
        isinstance(value, str) and value.isascii() and value.isdigit(), "Invalid Box ID"
    )
    return value


class Controller:
    def __init__(self, request: dict[str, object]):
        discovery = json.loads(
            subprocess.check_output(
                ["/.sprite/bin/sprite-env", "connectors", "find", "box"], timeout=10
            )
        )
        require(discovery["match"] == "connected", "Connector denied")
        c = discovery["connector"]
        require(
            c["id"] == request["connection"]
            and c["provider_account_id"] == request["account"],
            "Account drift",
        )
        require(
            c["access_policy"] == request["policy"]
            and c["access_policy"]["sprite_labels"] == ["fornivo-controller"]
            and not c["access_policy"].get("allow_all"),
            "Policy drift",
        )
        gateway = urlsplit(c["gateway_base_url"])
        require(
            gateway.scheme == "http"
            and gateway.netloc == "sprite.internal"
            and not gateway.query
            and not gateway.fragment,
            "Unknown gateway",
        )
        self.base = gateway.path.rstrip("/")
        self.account = numeric(str(c["provider_account_id"]).removeprefix("box_"))
        self.statuses = []

    def request(
        self,
        path: str,
        body: bytes | None = None,
        content_type: str = "application/json",
        *,
        binary: bool = False,
    ) -> bytes:
        client = http.client.HTTPConnection("sprite.internal", timeout=15)
        try:
            method = "GET" if body is None else "POST"
            client.request(
                method,
                self.base + path,
                body,
                {"Content-Type": content_type} if body else {},
            )
            result = client.getresponse()
            self.statuses.append(result.status)
            require(
                result.status == (201 if body else 200), "Unexpected gateway status"
            )
            data = result.read(MAX_RESPONSE + 1)
            require(len(data) <= MAX_RESPONSE, "Response too large")
            if binary:
                require(data.startswith(b"PK\x03\x04"), "Invalid workbook response")
            return data
        finally:
            client.close()

    def folder(self, name: str, parent: str) -> str:
        require(name in (FOLDER, "Inputs"), "Folder outside fixture")
        body = json.dumps({"name": name, "parent": {"id": numeric(parent)}}).encode()
        created = json.loads(self.request("/2.0/folders", body))
        folder = numeric(created["id"])
        print(json.dumps({"created": name, "id": folder}), flush=True)
        self.verify_folder(folder, name, parent)
        return folder

    def verify_folder(self, folder: str, name: str, parent: str) -> None:
        fields = "id,name,parent,shared_link,has_collaborations,owned_by"
        info = json.loads(
            self.request(f"/2.0/folders/{numeric(folder)}?fields={fields}")
        )
        require(
            info["name"] == name
            and info["parent"]["id"] == parent
            and info["id"] == folder,
            "Folder drift",
        )
        require(
            info["shared_link"] is None
            and info["has_collaborations"] is False
            and info["owned_by"]["id"] == self.account,
            "Unexpected sharing or owner",
        )

    def upload(
        self, name: str, parent: str, data: bytes, file_id: str | None = None
    ) -> str:
        require(name in (REPORT, "Rates.xlsx"), "Unexpected workbook")
        boundary = uuid4().hex
        attrs = json.dumps({"name": name, "parent": {"id": numeric(parent)}})
        start = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="attributes"\r\n\r\n{attrs}\r\n'
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
            "Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n"
        )
        body = start.encode() + data + f"\r\n--{boundary}--\r\n".encode()
        route = (
            "/upload/files/content"
            if file_id is None
            else f"/upload/files/{numeric(file_id)}/content"
        )
        response = json.loads(
            self.request(route, body, f"multipart/form-data; boundary={boundary}")
        )
        (item,) = response["entries"]
        print(json.dumps({"created": name, "id": numeric(item["id"])}), flush=True)
        require(
            item["name"] == name and (not file_id or item["id"] == file_id),
            "Upload identity changed",
        )
        return item["id"]

    def metadata(self, file_id: str, name: str, parent: str) -> dict[str, object]:
        row = json.loads(self.request(f"/2.0/files/{numeric(file_id)}?fields={FIELDS}"))
        require(
            row["id"] == file_id
            and row["name"] == name
            and row["parent"]["id"] == parent,
            "File drift",
        )
        require(
            row["shared_link"] is None and row["owned_by"]["id"] == self.account,
            "Wrong owner or sharing",
        )
        return {
            "id": file_id,
            "parent": parent,
            "version": numeric(row["file_version"]["id"]),
            "etag": row["etag"],
            "sha1": row["sha1"],
            "size": row["size"],
        }

    def download(self, file_id: str, name: str, parent: str) -> dict[str, object]:
        pin = self.metadata(file_id, name, parent)
        route = f"/2.0/files/{file_id}/content?version={pin['version']}"
        data = self.request(route, binary=True)
        require(pin == self.metadata(file_id, name, parent), "Changed during download")
        require(
            len(data) == pin["size"]
            and hashlib.sha1(data, usedforsecurity=False).hexdigest() == pin["sha1"],
            "Box digest mismatch",
        )
        return {
            **pin,
            "sha256": hashlib.sha256(data).hexdigest(),
            "bytes": base64.b64encode(data).decode(),
        }


def execute(c: Controller, r: dict[str, object]) -> dict[str, object]:
    action = r["action"]
    if action == "discover":
        return {
            "account_numeric": c.account.isdigit(),
            "account_length": len(c.account),
        }
    if action == "create":
        return {"folder": c.folder(FOLDER, "0")}
    folder = numeric(r["folder"])
    c.verify_folder(folder, FOLDER, "0")
    if action == "inputs":
        return {"inputs": c.folder("Inputs", folder)}
    inputs = numeric(r["inputs"])
    c.verify_folder(inputs, "Inputs", folder)
    if action == "stage":
        files = {
            path: base64.b64decode(r[path], validate=True) for path in (REPORT, SOURCE)
        }
        require(files == package(3), "Unexpected staging data")
        return {
            "report": c.upload(REPORT, folder, files[REPORT]),
            "source": c.upload("Rates.xlsx", inputs, files[SOURCE]),
        }
    report, source = numeric(r["report"]), numeric(r["source"])
    if action == "rate4":
        data = base64.b64decode(r[SOURCE], validate=True)
        require(data == package(4)[SOURCE], "Unexpected rate 4 data")
        require(
            c.metadata(source, "Rates.xlsx", inputs) == r["before"],
            "Source changed since rate 3",
        )
        return {"source": c.upload("Rates.xlsx", inputs, data, source)}
    require(action in ("download", "recheck"), "Unknown action")
    read = c.download if action == "download" else c.metadata
    return {
        REPORT: read(report, REPORT, folder),
        SOURCE: read(source, "Rates.xlsx", inputs),
    }


if __name__ == "__main__":
    request = json.load(sys.stdin)
    try:
        controller = Controller(request)
        output = execute(controller, request)
        print(json.dumps({"result": output, "statuses": controller.statuses}))
    except (
        subprocess.SubprocessError,
        ValueError,
        KeyError,
        TimeoutError,
        OSError,
        http.client.HTTPException,
    ) as error:
        print(
            json.dumps(
                {
                    "error": type(error).__name__,
                    "statuses": controller.statuses
                    if "controller" in globals()
                    else [],
                }
            )
        )
