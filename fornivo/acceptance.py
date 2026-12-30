"""Record all five M2 controls and return only the verified live offer to the controller."""

import base64
import json
from contextlib import closing
from pathlib import Path

from fornivo.deployment import inspect_release
from fornivo.evidence import historical
from fornivo.ledger import Ledger
from fornivo.release import Currentness, Readiness, canonical, digest
from fornivo.scope import require
from fornivo.sprites import CASES, DENY, Fly, Records, now, write_once
from fornivo.verification import inputs, validate
from fornivo.workflow import state

# No provider credential or management client crosses this boundary.
RECEIVE = """
import base64, json, os, sys, tempfile
from pathlib import Path
os.chdir('/home/sprite/fornivo')
sys.path.insert(0,os.getcwd())
from fornivo.live_box import Controller, PinnedBox
from fornivo.workflow import Releases
from fornivo.ledger import Ledger
from fornivo.release import digest, Readiness
from fornivo.scope import require
packet=json.load(sys.stdin)
params=packet["box"]
gateway=Controller(params)
reader=PinnedBox(gateway,params)
reader.guard()
ledger=Ledger(Path("private.sqlite"))
service=Releases(ledger,reader)
with tempfile.TemporaryDirectory() as directory:
    root=Path(directory)
    for name,item in packet["proof"].items():
        require(Path(name).name==name and name.endswith(".json"),"Bad receipt path")
        (root/name).write_bytes(base64.b64decode(item,validate=True))
    view=service.import_proof(params["release"],root,packet["pin"],"rate4")
    require(view.readiness==Readiness.REFRESH_REQUIRED and not view.export_approved,"Unexpected delivery state")
reader.guard()
ledger.close()
print(json.dumps({"database":base64.b64encode(Path("private.sqlite").read_bytes()).decode(),
     "statuses":gateway.statuses,"downloads":reader.downloads,"head":view.record.head}))
"""


def check_isolation(receipt: dict, trace: dict) -> None:
    access = receipt["isolation"]
    require(
        access["connected"] == access["service_grants"] == 0
        and access["network"] == DENY
        and access["credential_vars"] is False
        and access["box"] == "restricted"
        and set(access["dns"]) == {"api.box.com", "example.org"}
        and all(e in (-2, -3) for e in access["dns"].values()),
        "Unconfirmed worker isolation",
    )
    require(
        trace["secret_env_count"] == 0
        and trace["slots_occupied"] == 3
        and trace["depth"] == 1
        and trace["template_ref_match"] is True
        and trace["ephemeral_disk"] is True,
        "Unsafe worker lineage",
    )


def _worker_result(
    fly: Records, origin: Path, case: str
) -> tuple[str, dict, dict, bytes]:
    template = fly.read("template-created")["id"]
    checkpoint = fly.read("checkpoint")["id"]
    receipt = fly.read(case + "-receipt")
    obs = receipt["observation"]
    data, pins = inputs(fly, origin, case)
    trace = fly.read(case + "-lineage")
    check_isolation(receipt, trace)
    created = receipt["created"]
    require(
        created["backend"] == "sprites_2"
        and created["checkpoint"] == checkpoint
        and created["parent_id"] == template
        and created["labels"] == [fly.name("template")],
        "Worker creation identity changed",
    )
    require(receipt["code_sha256"] == fly.read("template-runtime"), "Runtime changed")
    worker = trace["worker_id"]
    require(
        worker == fly.read(case + "-cleanup")["deleted"] == receipt["created"]["id"]
        and trace["parent_id"] == template
        and trace["fork_origin"]["checkpoint_id"] == checkpoint
        and trace["receipt_sha256"]
        == digest((fly.folder / (case + "-receipt.json")).read_bytes())
        and pins == receipt["box_files"]
        and fly.read(case + "-decision")["accepted"] is True,
        "Mismatched receipt or worker",
    )
    return worker, obs, trace, data


def verify_controls(fly: Records, origin: Path) -> dict:
    gate = fly.read("scope")["gate0_index"]
    require(
        digest((origin / "index.json").read_bytes()) == gate,
        "Gate 0 trust anchor changed",
    )
    for name, pin in json.loads((origin / "index.json").read_bytes())["sha256"].items():
        require(
            Path(name).name == name
            and not (origin / name).is_symlink()
            and digest((origin / name).read_bytes()) == pin,
            "Gate 0 file changed",
        )
    controls = []
    identities = set()
    profiles = set()
    for case in CASES:
        worker, obs, trace, data = _worker_result(fly, origin, case)
        require(worker not in identities, "Duplicate worker")
        identities.add(worker)
        baseline = json.loads((origin / (case + "-receipt.json")).read_bytes())[
            "observation"
        ]
        validate(case, obs, data, baseline["bridge_sha256"])
        require(obs["engine"] == baseline["engine"], "Changed engine")
        updated = obs["full_update_calculate_all"]
        for output in (obs["no_update"], updated):
            if output:
                require(output["worker"] not in profiles, "Reused calculation profile")
                profiles.add(output["worker"])
        controls.append(
            {
                "case": case,
                "saved": obs["saved"],
                "initial": obs["no_update"]["display"],
                "recalculated": updated["value"] if updated else None,
                "status": obs["status"],
                "payload_sha256": obs["payload_sha256"],
                "receipt_sha256": trace["receipt_sha256"],
            }
        )
    return {
        "controls": controls,
        "distinct_workers": len(identities),
        "profiles": len(profiles),
    }


def control_index(fly: Fly, origin: Path) -> str:
    root = fly.folder
    verified = verify_controls(fly, origin)
    write_once(root / "folders.json", (origin / "folders.json").read_bytes())
    write_once(root / "rate3.zip", (origin / "rate3.zip").read_bytes())
    hashes = {
        p.name: digest(p.read_bytes())
        for p in root.iterdir()
        if p.suffix in (".json", ".zip")
    }
    fly.record(
        "index",
        {
            "time": now(),
            "mode": "local broker with real Sprites 2 and Box",
            **verified,
            "sha256": hashes,
            "scope": "historical rate 3 and current rate 4 synthetic Box fixtures",
        },
    )
    return digest((root / "index.json").read_bytes())


def verify_ledger(fly: Records, pin: str) -> dict:
    with closing(Ledger(fly.folder / "private.sqlite")) as ledger:
        require(
            ledger.db.execute("PRAGMA integrity_check").fetchone() == ("ok",),
            "Ledger damaged",
        )
        review = fly.read("review")
        view = state(ledger.read(review["release"]))
        proof = historical(view.record.manifest, fly.folder, pin, "rate4")
        require(
            view.record.manifest.identity == review["identity"]
            and view.record.head == fly.read("ingested")["head"]
            and view.currentness == Currentness.CURRENT
            and view.readiness == proof.readiness == Readiness.REFRESH_REQUIRED
            and view.proof["index_sha256"] == pin
            and not view.export_approved,
            "Invalid current ledger",
        )
        return {
            "currentness": view.currentness,
            "readiness": view.readiness,
            "manifest": view.record.manifest.identity,
            "engine": proof.engine,
            "saved": proof.saved,
            "initial": proof.initial,
            "recalculated": proof.recalculated,
            "export_approved": view.export_approved,
            "time": now(),
        }


def deliver(fly: Fly, origin: Path, pin: str) -> dict:
    review = fly.read("review")
    require(
        digest((fly.folder / "index.json").read_bytes()) == pin, "Receipt index drift"
    )
    if not (fly.folder / "return.json").exists():
        inspect_release(fly, origin, reopen=True)
    require(fly.read("return")["identity"] == review["identity"], "Return mismatch")
    proof = {
        name: base64.b64encode((fly.folder / name).read_bytes()).decode()
        for name in (
            "index.json",
            "folders.json",
            "missing-receipt.json",
            "missing-lineage.json",
            "rate4-receipt.json",
            "rate4-lineage.json",
        )
    }
    params = {
        **fly.connection(),
        **fly.read("folders"),
        "pins": json.loads((origin / "rate4.json").read_bytes())["files"],
        "release": review["release"],
    }
    packet = {"proof": proof, "pin": pin, "box": params}
    result = json.loads(
        fly.execute(
            "controller", "python3", "-c", RECEIVE, data=canonical(packet), seconds=120
        )
    )
    db = base64.b64decode(result.pop("database"), validate=True)
    require(
        set(result["statuses"]) == {200} and db.startswith(b"SQLite format 3\0"),
        "Proof return failed",
    )
    write_once(fly.folder / "private.sqlite", db)
    fly.record("ingested", result)
    checked = verify_ledger(fly, pin)
    fly.record(
        "controller-receipt",
        {**checked, "index_sha256": pin, "ledger_sha256": digest(db)},
    )
    return checked
