"""Read-only Box integration for the previously approved two-file synthetic scope."""

import base64
import json
import sys
from contextlib import closing
from dataclasses import asdict
from pathlib import Path, PurePosixPath

from fornivo.box import Item, Page, Pin, box_id
from fornivo.ledger import Ledger
from fornivo.release import Currentness, digest
from fornivo.scope import Changed, require, workbook_path
from fornivo.workflow import Releases
from gate0.box_probe import FOLDER, Controller


class PinnedBox:
    """Expose only the two pinned IDs and require exact names and parents."""

    def __init__(self, gateway: Controller, request: dict):
        self.gateway = gateway
        self.root = box_id(request["folder"])
        self.child = box_id(request["inputs"])
        self.files = {}
        for path, fields in request["pins"].items():
            pin = Pin(path=workbook_path(path), **fields)
            parent = (
                self.root
                if PurePosixPath(path).parent == PurePosixPath(".")
                else self.child
            )
            require(
                pin.parent == parent and pin.id not in self.files, "Wrong file scope"
            )
            self.files[box_id(pin.id)] = pin
        require(
            len(self.files) == 2 and self.child != self.root,
            "Expected two private inputs",
        )
        self.downloads = []

    def guard(self) -> None:
        self.gateway.verify_folder(self.root, FOLDER, "0")
        self.gateway.verify_folder(self.child, "Inputs", self.root)

    def metadata(self, file_id: str) -> Item:
        pin = self.files[file_id]
        name = PurePosixPath(pin.path).name
        actual = self.gateway.metadata(file_id, name, pin.parent)
        expected = asdict(pin)
        del expected["path"], expected["sha256"]
        if actual != expected:
            raise Changed("Box identity or version changed since approval")
        return Item(name=name, kind="file", **actual)

    def page(self, folder: str, cursor: str | None) -> Page:
        require(
            folder in (self.root, self.child) and cursor is None,
            "Outside approved scope",
        )
        items = [self.metadata(p.id) for p in self.files.values() if p.parent == folder]
        if folder == self.root:
            items.append(Item(self.child, self.root, "Inputs", "folder"))
        return Page(tuple(items))

    def download(self, file_id: str, version: str, limit: int) -> bytes:
        pin = self.files[file_id]
        require(
            pin.version == box_id(version) and pin.size == limit, "Unapproved download"
        )
        data = self.gateway.request(
            f"/2.0/files/{pin.id}/content?version={pin.version}", binary=True
        )
        if len(data) != limit or digest(data) != pin.sha256:
            raise Changed("Changed Box bytes")
        self.downloads.append({"id": file_id, "version": version, "sha256": pin.sha256})
        return data


def inspect_live(gateway: Controller, request: dict, ledger: Ledger) -> dict:
    reader = PinnedBox(gateway, request)
    reader.guard()
    service = Releases(ledger, reader)
    if "release" in request:
        view = service.current(request["release"])
        require(view.scope_approved, "Reapproval required after revocation or drift")
    else:
        require(not ledger.ids(), "Existing run must be reopened by ID")
        view = service.review(request["report_path"])
    m = view.record.manifest
    require(
        view.currentness == Currentness.CURRENT
        and m.archive_sha256 == request["approved_zip"]
        and {m.report.id: m.report, m.source.id: m.source} == reader.files,
        "Unapproved package",
    )
    if not view.scope_approved:
        view = service.scope(view.record.id, m.identity, m.paths)
    reader.guard()
    return {
        "release": view.record.id,
        "manifest": asdict(m),
        "identity": m.identity,
        "archive": base64.b64encode(view.record.archive).decode(),
        "downloads": reader.downloads,
        "currentness": view.currentness,
        "scope_approved": view.scope_approved,
        "statuses": gateway.statuses,
    }


if __name__ == "__main__":
    job = json.load(sys.stdin)
    with closing(Ledger(Path("private.sqlite"))) as history:
        print(json.dumps(inspect_live(Controller(job), job, history)))
