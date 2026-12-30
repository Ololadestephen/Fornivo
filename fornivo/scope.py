"""One portable namespace for selected Box paths and ZIP members."""

import re
import unicodedata
from urllib.parse import unquote


class Blocked(ValueError):
    """The input cannot safely be used for this delivery."""


class Missing(Blocked):
    pass


class Ambiguous(Blocked):
    pass


class Changed(Blocked):
    pass


def require(condition: bool, message: str) -> None:
    if not condition:
        raise Blocked(message)


def portable(path: str) -> str:
    require(
        isinstance(path, str) and 0 < len(path) <= 512 and len(path.split("/")) <= 12,
        "Invalid path length or depth",
    )
    require(path == unicodedata.normalize("NFC", path), "Noncanonical path")
    for part in path.split("/"):
        require(
            bool(part)
            and not part.startswith((".", " "))
            and not part.endswith((".", " ")),
            "Unsafe relative path",
        )
        require(
            len(part.encode()) <= 255
            and all(ch.isprintable() and ch not in '<>:"\\|?*%#' for ch in part),
            "Unsafe path character",
        )
        require(
            not re.fullmatch(
                r"CON|AUX|PRN|NUL|COM[1-9]|LPT[1-9]", part.split(".")[0], re.IGNORECASE
            ),
            "Reserved filename",
        )
    return path


def relative_target(raw: str) -> str:
    require(
        not re.search(r"%(?:2f|5c|25)", raw, re.IGNORECASE),
        "Encoded separator or repeated escaping",
    )
    try:
        path = unquote(raw, errors="strict")
    except UnicodeError as exc:
        raise Blocked("Invalid UTF-8 target") from exc
    return portable(path.removeprefix("./"))


def workbook_path(path: str) -> str:
    require(
        portable(path).lower().endswith(".xlsx"), "Only XLSX workbooks are supported"
    )
    return path
