"""Local, explicitly selected Box metadata and byte snapshot. No network fallback."""

import json
import os
import stat
from pathlib import Path

from fornivo.box import MAX_ENTRIES, Item, Page, box_id
from fornivo.scope import Ambiguous, Blocked, Changed, Missing, portable, require

CATALOG_LIMIT = 2 * 1024 * 1024


def _read(directory: Path, components: list[str], limit: int) -> bytes:
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    folder = os.open(directory, flags | os.O_DIRECTORY)
    try:
        for component in components[:-1]:
            child = os.open(component, flags | os.O_DIRECTORY, dir_fd=folder)
            os.close(folder)
            folder = child
        with os.fdopen(os.open(components[-1], flags, dir_fd=folder), "rb") as stream:
            info = os.fstat(stream.fileno())
            require(
                stat.S_ISREG(info.st_mode) and info.st_size <= limit,
                "Invalid or oversize snapshot file",
            )
            return stream.read(limit + 1)
    finally:
        os.close(folder)


class Snapshot:
    def __init__(self, directory: Path):
        self.directory = directory
        self.root, self.items = self._load()

    def _load(self) -> tuple[str, dict[str, Item]]:
        try:
            data = json.loads(_read(self.directory, ["box.json"], CATALOG_LIMIT))
            root = box_id(data["root"])
            rows = data["items"]
            require(
                isinstance(rows, list) and len(rows) <= MAX_ENTRIES,
                "Invalid snapshot inventory",
            )
            items = {}
            for row in rows:
                entry = Item(**row)
                require(
                    "/" not in portable(entry.name)
                    and entry.kind in ("folder", "file"),
                    "Invalid snapshot entry",
                )
                box_id(entry.parent)
                if box_id(entry.id) in items or entry.id == root:
                    raise Ambiguous("Duplicate Box ID in snapshot")
                items[entry.id] = entry
            return root, items
        except (
            TypeError,
            KeyError,
            UnicodeError,
            json.JSONDecodeError,
            RecursionError,
        ) as exc:
            raise Blocked("Invalid Box snapshot metadata") from exc

    def page(self, folder: str, cursor: str | None) -> Page:
        require(cursor is None, "Invalid local cursor")
        return Page(tuple(i for i in self.items.values() if i.parent == folder))

    def metadata(self, file_id: str) -> Item:
        if self._load() != (self.root, self.items):
            raise Changed("Snapshot changed. Reopen it before continuing.")
        return self.items[file_id]

    def download(self, file_id: str, version: str, limit: int) -> bytes:
        entry = self.items[file_id]
        require(
            entry.kind == "file" and entry.version == version,
            "Incorrect requested version",
        )
        parts = [entry.name]
        while entry.parent != self.root:
            require(
                entry.parent in self.items and len(parts) < 12, "Invalid folder chain"
            )
            entry = self.items[entry.parent]
            require(entry.kind == "folder", "Invalid folder chain")
            parts.append(entry.name)
        try:
            return _read(self.directory, parts[::-1], limit)
        except FileNotFoundError as exc:
            raise Missing("Snapshot file is missing") from exc
