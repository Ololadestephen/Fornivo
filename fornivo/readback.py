"""Accept only observed numeric formulas on the exact selected release."""

import math
import operator
import re

from fornivo.release import Manifest, Readiness
from fornivo.scope import require
from fornivo.xlsx import Check

OPERATIONS = {
    "+": operator.add,
    "-": operator.sub,
    "*": operator.mul,
    "/": operator.truediv,
}


def expected(check: Check) -> float:
    value = float(check.source_value)
    suffix = re.fullmatch(
        r"\$?[A-Z]+\$?[0-9]+(?:([+*/-])([0-9.]+))?", check.formula.rsplit("!", 1)[1]
    )
    require(suffix is not None, "Unsupported arithmetic")
    if suffix[1]:
        n = float(suffix[2])
        require(suffix[1] != "/" or n != 0, "Division by zero")
        value = OPERATIONS[suffix[1]](value, n)
    require(math.isfinite(value), "Out of range result")
    return value


def validate_cell(path: str, check: Check, first: dict, final: dict) -> bool:
    sheet = check.source_sheet
    address = check.formula.rsplit("!", 1)[1]
    allowed = {f"='{path}'#$" + name + "." + address for name in (sheet, f"'{sheet}'")}
    require(
        first["formula"] == final["formula"] and first["formula"] in allowed,
        "Calc resolved a different formula",
    )
    for item in (first, final):
        require(
            item["error"] == 0
            and math.isfinite(item["value"])
            and item["display"].strip(),
            "Cell error",
        )
    require(
        final["linked"] == float(check.source_value)
        and math.isclose(final["value"], expected(check), rel_tol=1e-14),
        "Calc did not confirm the pinned source",
    )
    return (
        float(check.saved) == first["value"] == final["value"]
        and first["display"] == final["display"]
        and first["linked"] == final["linked"]
    )


def decide(
    manifest: Manifest, missing: dict, bundle: dict, bridge: str
) -> dict[str, object]:
    for result, pin in (
        (missing, manifest.report.sha256),
        (bundle, manifest.archive_sha256),
    ):
        require(
            result["engine"].startswith("LibreOffice ")
            and result["payload"] == pin
            and result["bridge"] == bridge
            and result["macro_execution"] == "NEVER_EXECUTE",
            "Wrong verification environment or payload",
        )
    require(
        missing["engine"] == bundle["engine"]
        and missing["status"] == "BLOCKED_MISSING_SOURCE"
        and missing["full_update_calculate_all"] is None
        and bundle["status"] == "CALCULATED",
        "Invalid control or calculation",
    )
    first = bundle["initial"]
    final = bundle["full_update_calculate_all"]
    observations = (missing["initial"], first, final)
    require(
        len({o["profile"] for o in observations}) == 3
        and all(len(o["cells"]) == len(manifest.checks) for o in observations)
        and missing["initial"]["cells"] == first["cells"],
        "Inconsistent or incomplete observations",
    )
    matched = [
        validate_cell(manifest.source.path, c, i, f)
        for c, i, f in zip(manifest.checks, first["cells"], final["cells"], strict=True)
    ]
    return {
        "manifest": manifest.identity,
        "engine": bundle["engine"],
        "readiness": Readiness.VERIFIED if all(matched) else Readiness.REFRESH_REQUIRED,
        "missing": missing,
        "bundle": bundle,
    }
