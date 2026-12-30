"""Read-only Box boundary. Only walk the two requested paths inside a selected root."""

import hashlib
import re
from dataclasses import dataclass
from typing import Protocol

from fornivo.opc import MAX_FILE
from fornivo.scope import (
    Ambiguous,
    Blocked,
    Changed,
    Missing,
    portable,
    require,
    workbook_path,
)

MAX_PAGES = 64
MAX_ENTRIES = 4096


def box_id(value: str) -> str:
    require(
        isinstance(value, str) and re.fullmatch(r"[0-9]{1,32}", value) is not None,
        "Missing or invalid Box identifier",
    )
    return value


@dataclass(frozen=True)
class Item:
    id: str
    parent: str
    name: str
    kind: str
    version: str | None = None
    etag: str | None = None
    size: int | None = None
    sha1: str | None = None


@dataclass(frozen=True)
class Page:
    items: tuple[Item, ...]
    next_cursor: str | None = None


class BoxReader(Protocol):
    """Adapters return complete metadata and must enforce their own I/O deadlines."""

    root: str

    def page(self, folder: str, cursor: str | None) -> Page: ...
    def metadata(self, file_id: str) -> Item: ...
    def download(self, file_id: str, version: str, limit: int) -> bytes: ...


@dataclass(frozen=True)
class Pin:
    path: str
    id: str
    parent: str
    version: str
    etag: str
    size: int
    sha1: str
    sha256: str


def children(reader: BoxReader, folder: str) -> dict[str, Item]:
    cursor = None
    visited = set()
    by_name = {}
    for _ in range(MAX_PAGES):
        page = reader.page(box_id(folder), cursor)
        for item in page.items:
            require(
                item.parent == folder and "/" not in portable(item.name),
                "Item outside selected folder",
            )
            box_id(item.id)
            key = item.name.casefold()
            if key in by_name:
                raise Ambiguous(
                    "Multiple Box items share a path, including case variants"
                )
            by_name[key] = item
            require(len(by_name) <= MAX_ENTRIES, "Folder inventory limit exceeded")
        cursor = page.next_cursor
        if cursor is None:
            return by_name
        require(
            isinstance(cursor, str) and cursor and cursor not in visited,
            "Invalid Box pagination",
        )
        visited.add(cursor)
    raise Blocked("Too many inventory pages")


def locate(reader: BoxReader, root: str, path: str) -> Item:
    require(root == reader.root, "Wrong selected Box root")
    folder = box_id(root)
    seen = {folder}
    parts = workbook_path(path).split("/")
    for index, name in enumerate(parts):
        entry = children(reader, folder).get(name.casefold())
        if entry is None:
            raise Missing(f"Missing workbook or folder at {path}")
        if entry.name != name:
            raise Ambiguous("Link and Box path differ in case")
        require(entry.id not in seen, "Cycle in Box inventory")
        if index == len(parts) - 1:
            require(entry.kind == "file", "Expected an XLSX file")
            return entry
        require(entry.kind == "folder", "Unsupported folder or shortcut")
        seen.add(entry.id)
        folder = entry.id
    raise Missing("Empty path")


def fetch(reader: BoxReader, root: str, path: str) -> tuple[Pin, bytes]:
    item = locate(reader, root, path)
    if reader.metadata(item.id) != item:
        raise Changed("Listing and file metadata differ")
    version = box_id(item.version)
    require(
        isinstance(item.etag, str)
        and 0 < len(item.etag) <= 128
        and item.etag.isprintable(),
        "Invalid ETag",
    )
    require(
        type(item.size) is int and 0 < item.size <= MAX_FILE,
        "Workbook size unavailable or too large",
    )
    require(
        isinstance(item.sha1, str)
        and re.fullmatch("[a-fA-F0-9]{40}", item.sha1) is not None,
        "Missing Box SHA-1",
    )
    data = reader.download(item.id, version, item.size)
    if reader.metadata(item.id) != item:
        raise Changed("Version or metadata changed during retrieval")
    require(type(data) is bytes and len(data) == item.size, "Download length mismatch")
    if hashlib.sha1(data, usedforsecurity=False).hexdigest() != item.sha1.lower():
        raise Changed("Downloaded bytes differ from Box metadata")
    return Pin(
        path,
        item.id,
        item.parent,
        version,
        item.etag,
        item.size,
        item.sha1.lower(),
        hashlib.sha256(data).hexdigest(),
    ), data
