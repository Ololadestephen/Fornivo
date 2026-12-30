"""Offline importer for independently pinned, operator-trusted Sprite receipts."""

import json
import re
from dataclasses import asdict, dataclass
from decimal import Decimal
from pathlib import Path

from fornivo.release import Manifest, Readiness, digest
from fornivo.scope import Blocked, require
from fornivo.xlsx import Check

MAX_RECORD = 256 * 1024


@dataclass(frozen=True)
class CheckResult:
    engine: str
    saved: str
    initial: str
    recalculated: str
    readiness: Readiness
    index_sha256: str
    baseline: dict
    bundle: dict


def _json(path: Path, pin: str) -> dict:
    require(path.is_file() and not path.is_symlink(), "Unavailable local receipt")
    with path.open("rb") as stream:
        data = stream.read(MAX_RECORD + 1)
    require(
        len(data) <= MAX_RECORD and digest(data) == pin,
        "Historical evidence digest mismatch",
    )
    return json.loads(data)


def _case(folder: Path, index: dict, case: str) -> dict:
    require(bool(re.fullmatch("[a-zA-Z0-9_-]+", case)), "Invalid receipt name")
    filename = case + "-receipt.json"
    origin = case + "-lineage.json"
    receipt = _json(folder / filename, index[filename])
    require(
        receipt["mode"] == "operator CLI, real Sprites 2", "Unsupported evidence mode"
    )
    lineage = _json(folder / origin, index[origin])
    created = receipt["created"]
    iso = receipt["isolation"]
    require(
        lineage["receipt_sha256"] == index[filename]
        and created["backend"] == "sprites_2"
        and lineage["worker_id"] == created["id"]
        and lineage["parent_id"] == created["parent_id"]
        and lineage["fork_origin"]["checkpoint_id"] == created["checkpoint"]
        and lineage["ephemeral_disk"] is True
        and lineage["template_ref_match"] is True
        and lineage["secret_env_count"] == 0,
        "Invalid worker lineage",
    )
    require(
        iso["box"] == "restricted"
        and iso["connected"] == iso["service_grants"] == 0
        and iso["credential_vars"] is False
        and iso["network"] == {"rules": [{"domain": "*", "action": "deny"}]},
        "Missing independent isolation evidence",
    )
    require(receipt["observation"]["case"] == case, "Receipt case mismatch")
    return {"receipt": receipt, "lineage": lineage}


def _number(value: object) -> Decimal:
    require(type(value) in (int, float), "Expected numeric engine readback")
    result = Decimal(str(value))
    require(result.is_finite(), "Invalid engine readback")
    return result


def _validate(m: Manifest, proof: dict, *, missing: bool) -> dict:
    receipt = proof["receipt"]
    observed = receipt["observation"]
    (check,) = m.checks
    files = {}
    for pin in (m.report,) if missing else (m.report, m.source):
        fields = asdict(pin)
        files[fields.pop("path")] = fields
    require(
        receipt["box_files"] == files
        and observed["sha256"] == {p: v["sha256"] for p, v in files.items()}
        and observed["payload_sha256"]
        == (m.report.sha256 if missing else m.archive_sha256),
        "Receipt does not cover these Box versions and bytes",
    )
    require(
        observed["cell"] == f"{check.sheet}!{check.cell}"
        and observed["cell_type"] == "FORMULA"
        and observed["macro_execution"] == "NEVER_EXECUTE"
        and _number(observed["saved"]) == Decimal(check.saved)
        and observed["engine"].startswith("LibreOffice "),
        "Unexpected check cell, engine or saved value",
    )
    _readback(check, observed, missing=missing)
    return observed


def _readback(check: Check, observed: dict, *, missing: bool) -> None:
    require(observed["fresh_report_generated"] is False, "Expected unchanged original")
    initial = observed["no_update"]
    require(
        initial["refresh"] is False
        and initial["error"] == 0
        and initial["display"]
        and initial["formula"],
        "No initial display evidence",
    )
    _number(initial["value"])
    result = observed["full_update_calculate_all"]
    if missing:
        require(
            result is None and observed["status"] == "BLOCKED_MISSING_SOURCE",
            "Missing-source control failed",
        )
        return
    _recalculation(check, observed)


def _recalculation(check: Check, observed: dict) -> None:
    initial = observed["no_update"]
    result = observed["full_update_calculate_all"]
    require(
        observed["status"] in ("REFRESH_REQUIRED", "FRESH_CONTROL")
        and result["refresh"] is True
        and check.source_value is not None
        and _number(result["linked_value"]) == Decimal(check.source_value)
        and result["error"] == 0
        and result["display"]
        and result["worker"] != initial["worker"]
        and initial["formula"] == result["formula"]
        and _number(result["value"]) == _number(observed["expected"]),
        "Recalculation failed",
    )


def historical(
    manifest: Manifest, folder: Path, trusted_index: str, case: str
) -> CheckResult:
    """The index pin must come from the operator, never from the workbook or snapshot."""
    try:
        index = _json(folder / "index.json", trusted_index)["sha256"]
        require(
            _json(folder / "folders.json", index["folders.json"])["folder"]
            == manifest.root,
            "Wrong Box root",
        )
        baseline = _case(folder, index, "missing")
        bundle = _case(folder, index, case)
        a, b = (p["receipt"]["created"] for p in (baseline, bundle))
        require(
            a["id"] != b["id"]
            and a["checkpoint"] == b["checkpoint"]
            and a["parent_id"] == b["parent_id"],
            "Expected independent forks of one checkpoint",
        )
        bare = _validate(manifest, baseline, missing=True)
        full = _validate(manifest, bundle, missing=False)
        require(full["engine"] == bare["engine"], "Inconsistent engine versions")
        initial = full["no_update"]
        refreshed = full["full_update_calculate_all"]
        readiness = Readiness.VERIFIED
        if (
            full["status"] == "REFRESH_REQUIRED"
            or initial["value"] != refreshed["value"]
            or initial["display"] != refreshed["display"]
            or Decimal(manifest.checks[0].saved) != _number(refreshed["value"])
        ):
            readiness = Readiness.REFRESH_REQUIRED
        return CheckResult(
            full["engine"],
            manifest.checks[0].saved,
            initial["display"],
            refreshed["display"],
            readiness,
            trusted_index,
            baseline,
            bundle,
        )
    except Blocked:
        raise
    except (KeyError, TypeError, ValueError, AttributeError, RecursionError) as exc:
        raise Blocked("Incomplete or incompatible historical verification") from exc
