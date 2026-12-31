"""Read just the two approved versions from an owned, private release folder."""

import base64
import hashlib
import json
from typing import TypedDict

from fornivo.box import box_id
from fornivo.box_cloud import FIELDS, Account, private
from fornivo.box_endpoints import API
from fornivo.box_transfer import box_request
from fornivo.delivery import GUIDE, RECEIPT
from fornivo.http_service import MAX_BODY
from fornivo.release import canonical, digest
from fornivo.scope import require

ARCHIVES = {"Fornivo-refresh-required.zip", "Fornivo-verified.zip", "Fornivo-table.zip"}
CHANGED = "The Box release changed. Reconnect and check the versions again."


MAX_RECEIPT = 512 * 1024


class FilePin(TypedDict):
    id: str
    name: str
    version: str
    size: int
    sha1: str


class Selection(TypedDict):
    files: list[FilePin]
    approval: str


def selection(account: Account, folder: str) -> Selection | None:
    if folder == "0":
        return None
    listing = account.api(
        f"folders/{box_id(folder)}/items?fields={FIELDS},size,sha1,file_version&limit=4"
    )
    rows = listing["entries"]
    if listing.get("total_count") != 3 or len(rows) != 3:
        return None
    files = {item["name"]: item for item in rows}
    archives = ARCHIVES.intersection(files)
    if len(archives) != 1 or not {GUIDE, RECEIPT} <= files.keys():
        return None
    if not all(
        f["type"] == "file"
        and f["parent"]["id"] == folder
        and private(f, account.owner)
        for f in rows
    ):
        return None
    pins: list[FilePin] = []
    for name, limit in ((archives.pop(), MAX_BODY), (RECEIPT, MAX_RECEIPT)):
        item = files[name]
        if type(item["size"]) is not int or not 0 < item["size"] <= limit:
            return None
        pins.append(
            {
                "name": name,
                "id": box_id(item["id"]),
                "version": box_id(item["file_version"]["id"]),
                "size": item["size"],
                "sha1": item["sha1"],
            }
        )
    require(pins[0]["id"] != pins[1]["id"], CHANGED)
    return {"files": pins, "approval": "open:" + digest(canonical([folder, pins]))}


def download(account: Account, pin: FilePin) -> bytes:
    data = box_request(
        API,
        f"/2.0/files/{pin['id']}/content?version={pin['version']}",
        pin["size"],
        token=account.token,
    )
    require(
        len(data) == pin["size"]
        and hashlib.sha1(data, usedforsecurity=False).hexdigest() == pin["sha1"],
        CHANGED,
    )
    return data


def reopen(account: Account, folder: str, expected: Selection) -> dict[str, str]:
    account.folder(folder)
    require(selection(account, folder) == expected, CHANGED)
    archive, receipt = [download(account, p) for p in expected["files"]]
    account.folder(folder)
    require(selection(account, folder) == expected, CHANGED)
    document = json.loads(receipt)
    require(
        document.get("zip_sha256") == digest(archive),
        "ZIP mismatch. Check the receipt in Box.",
    )
    return {
        key: base64.b64encode(value).decode("ascii")
        for key, value in (("archive", archive), ("receipt", receipt))
    }
