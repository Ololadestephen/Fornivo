"""Inspect one direct external book. No formula evaluation or workbook writes."""

import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from xml.etree.ElementTree import Element

from fornivo.formatting import check_layout, read_properties, read_styles
from fornivo.opc import REL, SHEET, Link, Parts
from fornivo.scope import Blocked, require, workbook_path

NS = f"{{{SHEET}}}"
RID = f"{{{REL}}}id"
ADDRESS = r"[A-Z]{1,3}[1-9][0-9]{0,6}"
FORMULA = re.compile(
    r"(?:\[(\d+)\]([A-Za-z_][\w.]*)|'\[(\d+)\]([^'\[\]]+)')!"
    r"(\$?[A-Z]{1,3}\$?[1-9][0-9]{0,6})(?:[+*/-][0-9]+(?:\.[0-9]+)?)?"
)
MAX_ROW = 1048576
MAX_COL = 16384


@dataclass(frozen=True)
class Check:
    sheet: str
    cell: str
    formula: str
    saved: str
    source_sheet: str
    source_cell: str
    source_value: str | None = None


@dataclass(frozen=True)
class Workbook:
    target: str | None
    checks: tuple[Check, ...]
    numbers: dict[tuple[str, str], str]


def _address(value: str) -> str:
    require(bool(re.fullmatch(ADDRESS, value)), "Unsupported cell address")
    letters = value.rstrip("0123456789")
    column = 0
    for letter in letters:
        column = column * 26 + ord(letter) - 64
    require(
        column <= MAX_COL and int(value[len(letters) :]) <= MAX_ROW,
        "Out-of-range address",
    )
    return value


def _check(sheet: str, cell: str, formula: str, saved: str) -> Check:
    match = FORMULA.fullmatch(formula)
    if not match:
        raise Blocked(
            "Unsupported formula. Use a single direct external cell reference."
        )
    slot, name, quoted_slot, quoted_name, ref = match.groups()
    require((slot or quoted_slot) == "1", "External book slot is not declared")
    return Check(
        sheet, cell, formula, saved, name or quoted_name, _address(ref.replace("$", ""))
    )


def _children(node: Element, allowed: str) -> None:
    tags = {NS + name for name in allowed.split()}
    for child in node:
        require(child.tag in tags, "Unsupported worksheet or workbook feature")
        if child.tag in {
            NS + t
            for t in (
                "sheet",
                "externalReference",
                "dimension",
                "pageMargins",
                "calcPr",
            )
        }:
            require(not len(child), "Unexpected nested workbook content")


def _one(node: Element, name: str) -> Element:
    matches = node.findall(NS + name)
    require(len(matches) == 1, "Expected one " + name)
    return matches[0]


def _follow(edges: dict[str, Link], node: Element, kind: str) -> str:
    edge = edges.pop(node.get(RID, ""), None)
    if edge is None or edge.kind != kind:
        raise Blocked("Broken workbook relationship")
    return edge.target


def _external(parts: Parts, path: str) -> str:
    root = parts.take(path, "externalLink")
    require(root.tag == NS + "externalLink", "Invalid external link")
    _children(root, "externalBook")
    book = _one(root, "externalBook")
    _children(book, "sheetNames sheetDataSet")
    allowed = {
        "sheetNames",
        "sheetName",
        "sheetDataSet",
        "sheetData",
        "row",
        "cell",
        "v",
    }
    require(
        all(n.tag in {NS + t for t in allowed} for n in book.iter() if n is not book),
        "Unsupported external cache",
    )
    edges = parts.links(path, {"externalLinkPath"})
    target = _follow(edges, book, "externalLinkPath")
    require(not edges, "Extra external targets")
    return workbook_path(target)


def _numeric(value: str) -> None:
    require(
        len(value) <= 64
        and bool(re.fullmatch(r"-?[0-9]+(?:\.[0-9]+)?(?:[Ee][+-]?[0-9]{1,3})?", value)),
        "Expected a numeric cell",
    )
    try:
        require(Decimal(value).is_finite(), "Nonfinite cell")
    except InvalidOperation as exc:
        raise Blocked("Invalid numeric cell") from exc


def _sheet(
    root: Element, name: str, numbers: dict[tuple[str, str], str]
) -> list[Check]:
    require(root.tag == NS + "worksheet", "Invalid worksheet")
    check_layout(root, workbook=False)
    _children(root, "sheetData dimension pageMargins")
    checks = []
    rows = set()
    table = _one(root, "sheetData")
    _children(table, "row")
    for row in table:
        rid = row.get("r", "")
        require(
            rid not in rows
            and re.fullmatch(r"[1-9][0-9]{0,6}", rid) is not None
            and row.get("hidden", "0") in ("0", "false"),
            "Invalid or hidden row",
        )
        rows.add(rid)
        _children(row, "c")
        for c in row:
            addr = _address(c.get("r", ""))
            require(
                addr.lstrip("ABCDEFGHIJKLMNOPQRSTUVWXYZ") == rid
                and (name, addr) not in numbers,
                "Duplicate or misplaced cell",
            )
            require(c.get("t", "n") == "n", "Only numeric cells are supported")
            _children(c, "f v")
            v = _one(c, "v")
            require(not len(v), "Invalid numeric value")
            value = v.text or ""
            _numeric(value)
            numbers[name, addr] = value
            if c.find(NS + "f") is not None:
                f = _one(c, "f")
                require(not f.attrib and not len(f), "Unsupported formula type")
                checks.append(_check(name, addr, f.text or "", value))
    return checks


def inspect(data: bytes, *, source: bool = False) -> Workbook:
    book = classify(data, plain_only=source)
    require(
        source or bool(book.checks),
        "Expected supported linked report and plain numeric source",
    )
    return book


def classify(data: bytes, *, plain_only: bool = False) -> Workbook:
    """Validate either role before choosing the report from a user selection."""
    parts = Parts(data)
    office = parts.links(
        "", {"officeDocument", "core-properties", "extended-properties"}
    )
    path = read_properties(parts, office)
    root = parts.take(path, "sheet.main")
    require(root.tag == NS + "workbook", "Invalid workbook")
    check_layout(root, workbook=True)
    _children(root, "sheets externalReferences calcPr")
    require(len(root.findall(NS + "calcPr")) <= 1, "Duplicate calculation settings")
    for calc in root.findall(NS + "calcPr"):
        require(
            calc.get("calcMode", "auto") == "auto"
            and calc.get("iterate", "0") in ("0", "false"),
            "Unsupported calculation settings",
        )
    edges = parts.links(path, {"worksheet", "externalLink", "styles", "theme"})
    read_styles(parts, edges)
    target = None
    if root.find(NS + "externalReferences") is not None:
        require(not plain_only, "Transitive links and cycles are unsupported")
        refs = _one(root, "externalReferences")
        _children(refs, "externalReference")
        ref = _one(refs, "externalReference")
        target = _external(parts, _follow(edges, ref, "externalLink"))
    sheets = _one(root, "sheets")
    _children(sheets, "sheet")
    names = set()
    checks = []
    numbers = {}
    for sheet in sheets:
        name = sheet.get("name", "")
        require(
            0 < len(name) <= 31
            and name.isprintable()
            and name.casefold() not in names
            and sheet.get("state", "visible") == "visible",
            "Invalid, hidden or duplicate worksheet",
        )
        names.add(name.casefold())
        xml = parts.take(_follow(edges, sheet, "worksheet"), "worksheet")
        checks.extend(_sheet(xml, name, numbers))
    require(bool(names) and not edges, "Missing sheets or unused relationships")
    parts.finish()
    require(
        bool(checks) == bool(target),
        "Expected supported linked report and plain numeric source",
    )
    return Workbook(target, tuple(checks), numbers)
