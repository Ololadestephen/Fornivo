"""Private fixture controller only. No visitor input, overwrite or sharing routes."""

import json
from collections.abc import Callable
from dataclasses import asdict
from typing import TypedDict
from uuid import uuid4

from fornivo.box import box_id
from fornivo.delivery import workbook_documents
from fornivo.live_box import PinnedBox
from fornivo.release import Manifest, canonical, digest, prepare
from fornivo.scope import require
from gate0.box_probe import MAX_RESPONSE, Controller

CREATE = "/2.0/folders"
UPLOAD = "/upload/files/content"


class Approval(TypedDict):
    manifest: str
    folder: str
    sha256: dict[str, str]


class SaveJob(TypedDict):
    folder: str
    inputs: str
    pins: dict[str, dict[str, object]]
    report_path: str
    checked: str
    proof: dict[str, object]
    approval: Approval


def release_files(
    manifest: Manifest, archive: bytes, proof: dict[str, object], checked: str
) -> tuple[Approval, dict[str, bytes]]:
    require(proof["manifest"] == manifest.identity, "Wrong verification record")
    delivery = workbook_documents(manifest, proof, checked)
    files = delivery.files(archive)
    require(
        all(0 < len(b) <= MAX_RESPONSE for b in files.values()),
        "Readback limit exceeded",
    )
    plan: Approval = {
        "manifest": manifest.identity,
        "folder": "Fornivo release " + delivery.archive[:12],
        "sha256": {key: digest(value) for key, value in files.items()},
    }
    return plan, files


def preview(gateway: Controller, job: SaveJob) -> tuple[PinnedBox, dict[str, bytes]]:
    reader = PinnedBox(gateway, job)
    reader.guard()
    candidate = prepare(reader, reader.root, job["report_path"])
    reader.guard()
    manifest = candidate.manifest
    require(
        {pin.id: pin for pin in (manifest.report, manifest.source)} == reader.files,
        "Input drift",
    )
    plan, files = release_files(
        manifest, candidate.archive(), job["proof"], job["checked"]
    )
    require(job["approval"] == plan, "Approve the exact release and destination")
    return reader, files


def create_file(gateway: Controller, folder: str, name: str, data: bytes) -> str:
    boundary = uuid4().hex
    attrs = json.dumps({"name": name, "parent": {"id": folder}})
    prefix = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="attributes"\r\n\r\n{attrs}\r\n'
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
        "Content-Type: application/octet-stream\r\n\r\n"
    )
    body = prefix.encode() + data + f"\r\n--{boundary}--\r\n".encode()
    response = gateway.request(
        UPLOAD, body, f"multipart/form-data; boundary={boundary}"
    )
    (item,) = json.loads(response)["entries"]
    require(item["name"] == name, "Unexpected upload response")
    return box_id(item["id"])


def read_back(
    gateway: Controller, folder: str, name: str, key: str, data: bytes
) -> dict[str, object]:
    pin = gateway.metadata(key, name, folder)
    version = box_id(pin["version"])
    remote = gateway.request(f"/2.0/files/{key}/content?version={version}")
    require(pin["size"] == len(data) and remote == data, "Saved bytes differ")
    require(
        gateway.metadata(key, name, folder) == pin, "Output changed during readback"
    )
    return {**pin, "sha256": digest(remote)}


def save(
    gateway: Controller, job: SaveJob, progress: Callable[[dict[str, str]], None]
) -> dict[str, object]:
    """Run once. A conflict or failed readback leaves a partial receipt for review."""
    reader, files = preview(gateway, job)
    name = job["approval"]["folder"]
    body = canonical({"name": name, "parent": {"id": "0"}})
    folder = box_id(json.loads(gateway.request(CREATE, body))["id"])
    require(
        folder not in ("0", reader.root, reader.child), "Unexpected folder identity"
    )
    progress({"created_folder": folder})
    outputs = {}
    seen = set(reader.files)
    for filename, data in files.items():
        gateway.verify_folder(folder, name, "0")
        key = create_file(gateway, folder, filename, data)
        require(key not in seen, "Reused file identity")
        seen.add(key)
        progress({"created_file": key, "name": filename})
        outputs[filename] = read_back(gateway, folder, filename, key, data)
    gateway.verify_folder(folder, name, "0")
    reader.guard()
    for pin in reader.files.values():
        reader.metadata(pin.id)
    return {
        "folder": folder,
        "files": outputs,
        "originals": [asdict(pin) for pin in reader.files.values()],
        "approval": job["approval"],
        "statuses": gateway.statuses,
    }
