"""Small recipient-facing documents for an already verified, immutable ZIP."""

import json
from dataclasses import dataclass

from fornivo.readback import decide
from fornivo.release import Manifest, Readiness, digest
from fornivo.scope import require

RECEIPT = "Verification.json"
GUIDE = "Recipient instructions.txt"


@dataclass(frozen=True)
class Delivery:
    filename: str
    archive: str
    receipt: str
    guide: str

    def files(self, archive: bytes) -> dict[str, bytes]:
        require(
            digest(archive) == self.archive, "Archive differs from the verified ZIP"
        )
        return {
            self.filename: archive,
            RECEIPT: self.receipt.encode(),
            GUIDE: self.guide.encode(),
        }


def documents(filename: str, summary: dict, advice: str) -> Delivery:
    archive = summary["zip_sha256"]
    guide = (
        f"Fornivo | {summary['result']}\n\n{advice}\n\n"
        f"ZIP file: {filename}\nSHA-256: {archive}\n"
        "This check covers only the packaged versions. If any file changes, run a new check.\n"
        "Share only with people authorized to see all the original file contents.\n"
    )
    receipt = json.dumps(summary, indent=2, allow_nan=False, sort_keys=True) + "\n"
    return Delivery(filename, archive, receipt, guide)


def workbook_documents(manifest: Manifest, proof: dict, checked: str) -> Delivery:
    """Revalidate observations. The caller separately enforces currentness and consent."""
    result = decide(
        manifest, proof["missing"], proof["bundle"], proof["bundle"]["bridge"]
    )
    require(
        all(proof.get(key) == value for key, value in result.items()),
        "Verification changed",
    )
    bundle = result["bundle"]
    cells = [
        {
            "sheet": check.sheet,
            "cell": check.cell,
            "saved": check.saved,
            "on_open": before["display"],
            "after_refresh": after["display"],
        }
        for check, before, after in zip(
            manifest.checks,
            bundle["initial"]["cells"],
            bundle["full_update_calculate_all"]["cells"],
            strict=True,
        )
    ]
    summary = {
        "checked": checked,
        "result": result["readiness"],
        "engine": result["engine"],
        "zip_sha256": manifest.archive_sha256,
        "report_sha256": manifest.report.sha256,
        "source_sha256": manifest.source.sha256,
        "missing_source": result["missing"]["status"],
        "cells": cells,
    }
    advice = (
        "Extract the entire ZIP. Keep both original workbooks together in the supplied folder structure.\n"
        f"Open the report in the tested engine ({result['engine']}). "
    )
    if result["readiness"] == Readiness.REFRESH_REQUIRED:
        filename = "Fornivo-refresh-required.zip"
        advice += (
            "The values shown on opening may be stale. Check the files and refresh trusted links "
            "before using the figures. Stop if refresh fails or the results differ from Verification.json."
        )
    else:
        filename = "Fornivo-verified.zip"
        advice += "The saved and refreshed values matched on the tested engine. Check the results against Verification.json."
    return documents(filename, summary, advice)


def table_documents(archive: str, result: dict, checked: str) -> Delivery:
    table = result["original"]["table"]
    require(
        result["readiness"] == "STRUCTURE VERIFIED"
        and result["original"]["payload"] == table["sha256"]
        and result["replay"] == {"payload": archive, "table": table},
        "Table replay mismatch.",
    )
    return documents(
        "Fornivo-table.zip",
        {
            "checked": checked,
            "result": "STRUCTURE VERIFIED",
            "zip_sha256": archive,
            "table": {k: table[k] for k in ("format", "rows", "columns", "sha256")},
        },
        "Extract the original table and open it as UTF-8 data. The file bytes, dimensions and row "
        "widths matched after ZIP replay. Check data accuracy separately. No formulas were evaluated.",
    )
