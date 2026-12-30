"""Run the synthetic acceptance cases on separate credential-free Sprites 2 forks."""

import json
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from fornivo.deployment import isolation
from fornivo.release import digest
from fornivo.scope import require
from fornivo.sprites import CASES, Fly, Records, check_limit, now
from gate0.engine import Observation
from gate0.fixture import REPORT, SOURCE, hashes, package
from gate0.run import check_readback
from gate0.worker import CASES as EXPECTATIONS

CALCULATE = """
import json,os,sys,tempfile
from pathlib import Path
sys.path.insert(0,"/home/sprite/fornivo")
from gate0.worker import verify
with tempfile.TemporaryDirectory() as scratch:
    os.environ["HOME"]=scratch
    source=Path(scratch)/"payload"
    with source.open("xb") as out:
        out.write(sys.stdin.buffer.read(65537))
    result=verify(sys.argv[1],source,sys.argv[2],Path('/home/sprite/fornivo'))
    print(json.dumps(result,allow_nan=False))
"""


def inputs(fly: Records, origin: Path, case: str) -> tuple[bytes, dict]:
    require(case in CASES, "Unsupported case")
    current = (fly.folder / "rate4.zip").read_bytes()
    review = fly.read("review")
    require(
        review["scope_approved"] is True
        and digest(current) == review["manifest"]["archive_sha256"],
        "Unapproved current archive",
    )
    prior = (origin / "rate3.zip").read_bytes()
    lookup = "rate4" if case in ("missing", "rate4") else "rate3"
    meta = json.loads((origin / (lookup + ".json")).read_bytes())
    data = current if lookup == "rate4" else prior
    require(digest(data) == meta["zip_sha256"], "Unexpected pinned archive")
    pins = meta["files"]
    if case in ("missing", "fresh"):
        path = REPORT if case == "missing" else SOURCE
        with ZipFile(BytesIO(data)) as z:
            data = z.read(path)
        pins = {path: pins[path]}
        require(digest(data) == pins[path]["sha256"], "Unexpected control bytes")
    return data, pins


def validate(case: str, result: dict, payload: bytes, bridge: str) -> None:
    rate, expected = EXPECTATIONS[case]
    fresh = case == "fresh"
    saved = 30 if fresh else 20
    require(
        result["case"] == case
        and result["payload_sha256"] == digest(payload)
        and result["sha256"] == hashes(package(rate, fresh=fresh))
        and result["saved"] == saved
        and result["fresh_report_generated"] is fresh,
        "Unexpected workbook input",
    )
    require(
        result["cell_type"] == "FORMULA"
        and result["cell"] == "Sheet1!A1"
        and result["bridge_sha256"] == bridge
        and result["macro_execution"] == "NEVER_EXECUTE"
        and result["engine"].startswith("LibreOffice ")
        and result["release_ready"] is False,
        "Unexpected engine",
    )

    check_values(result, expected, rate, saved, fresh)


def check_values(
    result: dict, expected: int | None, rate: int | None, saved: int, fresh: bool
) -> None:
    initial = Observation(**result["no_update"])
    check_readback(initial, saved, 3 if fresh else 2, refresh=False)
    updated = result["full_update_calculate_all"]
    if expected is None:
        require(
            updated is None and result["status"] == "BLOCKED_MISSING_SOURCE",
            "Missing control did not block",
        )
        return
    actual = Observation(**updated)
    check_readback(actual, expected, rate, refresh=True)
    require(
        result["expected"] == expected
        and initial.worker != actual.worker
        and actual.formula == initial.formula
        and result["status"] == ("FRESH_CONTROL" if fresh else "REFRESH_REQUIRED"),
        "Invalid control outcome",
    )


def lineage(
    fly: Fly,
    case: str,
    info: dict,
    template: dict,
    inventory: dict,
    *,
    parents: tuple[str, ...] = ("controller", "template"),
    cases: tuple[str, ...] = CASES,
) -> dict:
    check_limit(info, case)
    origin = info["fork_origin"]
    expected = {fly.name(r): fly.read(r + "-created")["id"] for r in (*parents, case)}
    require(
        inventory == expected and len(set(expected.values())) == len(parents) + 1 <= 3,
        "Invalid slot inventory",
    )
    require(
        info["fork_depth"] == 1
        and origin["source_compute_ref"] == template["ref"]
        and origin["checkpoint_id"] == fly.read("checkpoint")["id"]
        and info["labels"] == [fly.name("template")],
        "Untrusted fork",
    )
    for earlier in cases[: cases.index(case)]:
        require(
            fly.read(earlier + "-cleanup")["deleted"] != info["id"], "Reused verifier"
        )
    return {
        "worker_id": info["id"],
        "parent_id": template["id"],
        "fork_origin": origin,
        "template_ref_match": True,
        "ephemeral_disk": True,
        "depth": info["fork_depth"],
        "slots_occupied": len(expected),
        "timestamp": now(),
        "secret_env_count": len(info["secret_env_names"]),
        "spend": info["spend_limit"],
    }


def run_worker(fly: Fly, origin: Path, case: str) -> str:
    require(
        not (fly.folder / (case + "-receipt.json")).exists(), "Duplicate verification"
    )
    start = now()
    data, pins = inputs(fly, origin, case)
    with ThreadPoolExecutor(max_workers=4) as pool:
        template = pool.submit(fly.detail, "template")
        slots = pool.submit(fly.inventory)
        access = pool.submit(isolation, fly, case)
        info = fly.detail(case)
    parent = template.result()
    trace = lineage(fly, case, info, parent, slots.result())
    verified = access.result()
    created = {
        **fly.read(case + "-created"),
        "backend": info["backend"],
        "labels": info["labels"],
        "parent_id": parent["id"],
        "checkpoint": trace["fork_origin"]["checkpoint_id"],
    }
    output = fly.execute(
        case, "python3", "-c", CALCULATE, case, digest(data), data=data, seconds=80
    )
    result = json.loads(output)
    receipt = {
        "mode": "operator CLI, real Sprites 2",
        "scope": "M2 synthetic controls via local Fly broker",
        "box_files": pins,
        "observation": result,
        "isolation": verified,
        "created": created,
        "started": start,
        "finished": now(),
        "code_sha256": fly.read("template-runtime"),
    }
    fly.record(case + "-receipt", receipt)
    trace["receipt_sha256"] = digest(
        (fly.folder / (case + "-receipt.json")).read_bytes()
    )
    fly.record(case + "-lineage", trace)
    baseline = json.loads((origin / (case + "-receipt.json")).read_bytes())[
        "observation"
    ]
    validate(case, result, data, baseline["bridge_sha256"])
    require(result["engine"] == baseline["engine"], "Changed engine version")
    return result["status"]


def serial(fly: Fly, origin: Path) -> None:
    for case in CASES:
        if (fly.folder / (case + "-cleanup.json")).exists():
            require(
                fly.read(case + "-decision")["accepted"] is True,
                "Previous check failed",
            )
            continue
        if not (fly.folder / (case + "-created.json")).exists():
            fly.provision(case)
        status = run_worker(fly, origin, case)
        fly.record(
            case + "-decision", {"accepted": True, "status": status, "time": now()}
        )
        print(case, status, flush=True)
        fly.retire(case)
