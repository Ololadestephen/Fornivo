"""Validate passive XLSX presentation parts without altering the workbook bytes."""

from fornivo.opc import NS, PACKAGE, Element, Link, Parts
from fornivo.scope import require

DRAW = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
APP = "{http://schemas.openxmlformats.org/officeDocument/2006/extended-properties}"
CORE = f"{{{PACKAGE}/metadata/core-properties}}"
OFFICE = "application/vnd.openxmlformats-officedocument."
UNSUPPORTED = (
    "Unsupported workbook formatting. Use plain numeric cells and simple styles."
)
STYLES = """styleSheet numFmts numFmt fonts font sz name family b i u strike color
    charset scheme fills fill patternFill fgColor bgColor borders border left right
    top bottom diagonal vertical horizontal cellStyleXfs xf cellXfs alignment
    protection cellStyles cellStyle dxfs tableStyles"""
THEME = """theme themeElements clrScheme dk1 dk2 lt1 lt2 accent1 accent2 accent3
    accent4 accent5 accent6 hlink folHlink srgbClr sysClr fontScheme majorFont
    minorFont latin ea cs font fmtScheme fillStyleLst solidFill schemeClr lnStyleLst
    ln prstDash miter effectStyleLst effectStyle effectLst bgFillStyleLst gradFill
    gsLst gs tint satMod shade lumMod lin path fillToRect objectDefaults extraClrSchemeLst"""
WORKBOOK_VIEW = {
    "fileVersion": "",
    "workbookPr": "",
    "workbookProtection": "",
    "bookViews": "workbookView",
}
SHEET_VIEW = {
    "sheetPr": "pageSetUpPr outlinePr tabColor",
    "sheetViews": "sheetView selection pane",
    "cols": "col",
    "sheetFormatPr": "",
    "pageSetup": "",
    "printOptions": "",
    "headerFooter": "oddFooter oddHeader evenFooter evenHeader firstFooter firstHeader",
}


def _tags(ns: str, names: str) -> set[str]:
    return {ns + name for name in names.split()}


def _passive(root: Element, allowed: set[str]) -> None:
    for node in root.iter():
        require(
            node.tag in allowed and all(not key.startswith("{") for key in node.attrib),
            UNSUPPORTED,
        )
        for key in ("hidden", "zeroHeight", "showFormulas", "filterMode"):
            require(node.get(key, "0") in ("false", "0"), UNSUPPORTED)
        require(node.get("showZeros", "1") in ("true", "1"), UNSUPPORTED)


def read_properties(parts: Parts, edges: dict[str, Link]) -> str:
    """Consume standard document properties, then require one workbook."""
    props = {
        "core-properties": (
            "docProps/core.xml",
            "application/vnd.openxmlformats-package.core-properties+xml",
            CORE + "coreProperties",
        ),
        "extended-properties": (
            "docProps/app.xml",
            OFFICE + "extended-properties+xml",
            APP + "Properties",
        ),
    }
    for key, link in list(edges.items()):
        if link.kind not in props:
            continue
        path, mime, tag = props[link.kind]
        require(
            link.target == path and parts.types.pop(path, None) == mime, UNSUPPORTED
        )
        root = parts.take(path)
        require(root.tag == tag, UNSUPPORTED)
        namespaces = (
            (CORE, "{http://purl.org/dc/elements/1.1/}", "{http://purl.org/dc/terms/}")
            if tag.startswith(CORE)
            else (
                APP,
                "{http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes}",
            )
        )
        for node in root.iter():
            require(
                node.tag.startswith(namespaces)
                and all(
                    k == "{http://www.w3.org/2001/XMLSchema-instance}type"
                    for k in node.attrib
                ),
                UNSUPPORTED,
            )
        del edges[key]
    require(len(edges) == 1, "Expected one workbook")
    return next(iter(edges.values())).target


def read_styles(parts: Parts, edges: dict[str, Link]) -> None:
    for key, link in list(edges.items()):
        if link.kind == "styles":
            require(link.target == "xl/styles.xml", UNSUPPORTED)
            root = parts.take(link.target, "styles")
            require(root.tag == NS + "styleSheet", UNSUPPORTED)
            _passive(root, _tags(NS, STYLES))
            custom = set()
            for fmt in root.iter(NS + "numFmt"):
                require(
                    fmt.get("formatCode")
                    in {"General", "0", "0.00", "#,##0", "#,##0.00"},
                    UNSUPPORTED,
                )
                custom.add(fmt.get("numFmtId"))
            # Calc includes unused accounting and percentage presets in cellStyleXfs.
            # Only cellXfs supplies the cell formatting indices.
            for xf in root.findall(NS + "cellXfs/" + NS + "xf"):
                require(
                    xf.get("numFmtId", "0") in {"0", "1", "2", "3", "4"} | custom,
                    UNSUPPORTED,
                )
        elif link.kind == "theme":
            require(
                link.target == "xl/theme/theme1.xml"
                and parts.types.pop(link.target, None) == OFFICE + "theme+xml",
                UNSUPPORTED,
            )
            root = parts.take(link.target)
            require(root.tag == DRAW + "theme", UNSUPPORTED)
            _passive(root, _tags(DRAW, THEME))
        else:
            continue
        del edges[key]


def _calc_extension(node: Element) -> None:
    require(not node.attrib and len(node) == 1, UNSUPPORTED)
    ext = node[0]
    require(
        ext.tag == NS + "ext"
        and ext.attrib == {"uri": "{7626C862-2A13-11E5-B345-FEFF819CDC9F}"}
        and len(ext) == 1,
        UNSUPPORTED,
    )
    settings = ext[0]
    require(
        settings.tag == "{http://schemas.libreoffice.org/}extCalcPr"
        and settings.attrib == {"stringRefSyntax": "CalcA1ExcelA1"}
        and not len(settings),
        UNSUPPORTED,
    )


def check_layout(root: Element, *, workbook: bool) -> None:
    """Remove only validated layout nodes from the in-memory inspection tree."""
    allowed = WORKBOOK_VIEW if workbook else SHEET_VIEW
    seen = set()
    for node in list(root):
        name = node.tag.removeprefix(NS)
        if workbook and node.tag == NS + "extLst":
            _calc_extension(node)
        elif name in allowed:
            _passive(node, _tags(NS, name + " " + allowed[name]))
            require(name != "workbookProtection" or not node.attrib, UNSUPPORTED)
            require(
                node.get("visibility", "visible") == "visible"
                and all(c.get("visibility", "visible") == "visible" for c in node),
                UNSUPPORTED,
            )
        else:
            continue
        require(name not in seen, UNSUPPORTED)
        seen.add(name)
        root.remove(node)
