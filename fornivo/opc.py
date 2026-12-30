"""Bounded reader for the supported Open Packaging Conventions subset."""

import stat
import zlib
from dataclasses import dataclass
from io import BytesIO
from pathlib import PurePosixPath
from xml.etree.ElementTree import Element, ParseError
from zipfile import ZIP_DEFLATED, ZIP_STORED, BadZipFile, ZipFile

from defusedxml.common import DefusedXmlException
from defusedxml.ElementTree import fromstring

from fornivo.scope import Blocked, portable, relative_target, require

MAX_FILE = 8 * 1024 * 1024
MAX_PART = 2 * 1024 * 1024
MAX_PARTS = 128
MAX_NODES = 80000
MAX_DEPTH = 40
PACKAGE = "http://schemas.openxmlformats.org/package/2006"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
SHEET = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml."
TYPES = "[Content_Types].xml"
RELS_TYPE = "application/vnd.openxmlformats-package.relationships+xml"
CORE_RELS = {
    PACKAGE + "/relationships/metadata/core-properties",
    "http://schemas.openxmlformats.org/officedocument/2006/relationships/metadata/core-properties",
}


def _parts(data: bytes) -> dict[str, Element]:
    require(
        0 < len(data) <= MAX_FILE and data.startswith(b"PK\x03\x04"),
        "Invalid or oversized XLSX",
    )
    parts = {}
    seen = set()
    remaining = MAX_FILE
    nodes = MAX_NODES
    try:
        with ZipFile(BytesIO(data)) as archive:
            require(len(archive.infolist()) <= MAX_PARTS, "Too many parts")
            for member in archive.infolist():
                name = (
                    member.filename
                    if member.filename == "_rels/.rels"
                    else portable(member.filename)
                )
                require(
                    name == member.orig_filename and name.casefold() not in seen,
                    "Duplicate or aliased ZIP entry",
                )
                seen.add(name.casefold())
                mode = stat.S_IFMT(member.external_attr >> 16)
                require(
                    mode in (0, stat.S_IFREG)
                    and not member.flag_bits & 1
                    and member.compress_type in (ZIP_DEFLATED, ZIP_STORED),
                    "Unsafe ZIP entry",
                )
                require(
                    name.endswith((".xml", ".rels")), "Unsupported binary or macro part"
                )
                require(
                    0 < member.file_size <= min(remaining, MAX_PART),
                    "Oversized workbook part",
                )
                remaining -= member.file_size
                root = fromstring(archive.read(member), forbid_dtd=True)
                stack = [(root, 1)]
                while stack:
                    node, depth = stack.pop()
                    nodes -= 1
                    require(
                        nodes >= 0 and depth <= MAX_DEPTH,
                        "XML complexity limit exceeded",
                    )
                    stack.extend((child, depth + 1) for child in node)
                parts[name] = root
    except (
        BadZipFile,
        ParseError,
        DefusedXmlException,
        zlib.error,
        UnicodeError,
        LookupError,
        NotImplementedError,
        EOFError,
    ) as exc:
        raise Blocked("Invalid XLSX archive or XML") from exc
    return parts


@dataclass(frozen=True)
class Link:
    kind: str
    target: str


class Parts:
    def __init__(self, data: bytes):
        self.remaining = _parts(data)
        self.types = {}
        types = self.take(TYPES)
        ns = f"{{{PACKAGE}/content-types}}"
        require(types.tag == ns + "Types", "Invalid content types")
        defaults = {
            "rels": RELS_TYPE,
            "png": "image/png",
            "jpeg": "image/jpeg",
            "xml": "application/xml",
        }
        for item in types:
            content = item.get("ContentType")
            if item.tag == ns + "Default":
                require(
                    defaults.pop(item.get("Extension"), None) == content
                    and content is not None,
                    "Unexpected default content type",
                )
            else:
                name = item.get("PartName", "")
                require(
                    item.tag == ns + "Override"
                    and name.startswith("/")
                    and name[1:] not in self.types,
                    "Invalid type override",
                )
                path = name[1:]
                if path.endswith(".rels"):
                    require(
                        content == RELS_TYPE and path in self.remaining,
                        "Invalid relationship override",
                    )
                self.types[path if path == "_rels/.rels" else portable(path)] = content
        require(not {"rels", "xml"}.intersection(defaults), "Missing default types")

    def take(self, path: str, kind: str | None = None) -> Element:
        require(path in self.remaining, "Missing or multiply referenced workbook part")
        if kind:
            require(
                self.types.pop(path, None) == MIME + kind + "+xml",
                "Unsupported workbook part type",
            )
        return self.remaining.pop(path)

    def links(self, owner: str, allowed: set[str]) -> dict[str, Link]:
        location = PurePosixPath(owner)
        part = str(location.parent / "_rels" / (location.name + ".rels"))
        root = self.take(part)
        self.types.pop(part, None)
        ns = f"{{{PACKAGE}/relationships}}"
        require(root.tag == ns + "Relationships", "Invalid relationship document")
        result = {}
        for edge in root:
            rid = edge.get("Id")
            uri = edge.get("Type", "")
            kind = (
                "core-properties" if uri in CORE_RELS else uri.removeprefix(REL + "/")
            )
            require(
                edge.tag == ns + "Relationship"
                and not len(edge)
                and bool(rid)
                and rid not in result
                and kind in allowed
                and (
                    uri in CORE_RELS
                    if kind == "core-properties"
                    else uri == REL + "/" + kind
                ),
                "Unsupported or duplicate relationship",
            )
            external = kind == "externalLinkPath"
            require(
                edge.get("TargetMode", "Internal")
                == ("External" if external else "Internal"),
                "Invalid link mode",
            )
            target = edge.get("Target", "")
            if external:
                path = relative_target(target)
            elif target.startswith("/"):
                path = relative_target(target[1:])
            else:
                path = str(location.parent / relative_target(target))
            result[rid] = Link(kind, path)
        return result

    def finish(self) -> None:
        require(
            not self.remaining and not self.types,
            "Unrecognized workbook parts or hidden relationships",
        )
