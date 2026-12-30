"""Ship only the selected runtime files, with no workstation state or credentials."""

import base64
import json
from pathlib import Path

import defusedxml

from fornivo.release import canonical, digest
from fornivo.scope import require
from fornivo.sprites import DENY, Fly, write_once

WORKER = (
    "__init__.py",
    "fixture.py",
    "worker.py",
    "engine.py",
    "run.py",
    "bundle.py",
    "CalcProbe.java",
)
CONTROLLER = (
    "__init__",
    "box",
    "live_box",
    "scope",
    "opc",
    "formatting",
    "xlsx",
    "workflow",
    "ledger",
    "evidence",
    "release",
)

STAGE = """
import base64, hashlib, json, os, sys
from pathlib import Path
os.umask(0o077)
base=Path('/home/sprite/fornivo')
base.mkdir(exist_ok=True)
manifest={}
for name, text in json.load(sys.stdin).items():
    p=base/name
    assert p.is_relative_to(base) and '..' not in p.parts
    p.parent.mkdir(exist_ok=True)
    data=base64.b64decode(text,validate=True)
    if not p.exists():
        with p.open('xb') as f: f.write(data)
    manifest[name]=hashlib.sha256(p.read_bytes()).hexdigest()
print(json.dumps(manifest))
"""
ISOLATION = """
import json,os,socket,subprocess
status=json.loads(subprocess.check_output(['/.sprite/bin/sprite-env','connectors','find','box'],timeout=8))
dns={}
for host in ('api.box.com','example.org'):
    try:
        socket.getaddrinfo(host,443)
        dns[host]=0
    except socket.gaierror as problem:
        dns[host]=problem.errno
suffixes=('TOKEN','API_KEY','PASSWORD','SECRET','ACCESS_KEY')
found=any(key.upper().endswith(suffixes) for key in os.environ)
summary={'box':status['match'],'dns':dns,'credential_vars':found}
print(json.dumps(summary))
"""


def files(controller: bool) -> dict[str, bytes]:
    if not controller:
        return {f"gate0/{name}": (Path("gate0") / name).read_bytes() for name in WORKER}
    result = {
        f"fornivo/{name}.py": (Path("fornivo") / (name + ".py")).read_bytes()
        for name in CONTROLLER
    }
    for name in ("__init__", "fixture", "box_probe"):
        result[f"gate0/{name}.py"] = (Path("gate0") / (name + ".py")).read_bytes()
    require(defusedxml.__version__ == "0.7.1", "Unexpected XML library version")
    for name in ("__init__", "common", "ElementTree"):
        result[f"defusedxml/{name}.py"] = (
            Path(defusedxml.__file__).with_name(name + ".py").read_bytes()
        )
    return result


def grants(fly: Fly, role: str) -> dict:
    info = fly.command("info", fly.name(role))
    require(
        info["id"] == fly.read(role + "-created")["id"]
        and not info["discovery"]["service_grants_truncated"],
        "Incomplete grant inventory",
    )
    connected = [c for c in info["connectors"] if c["allowed"]]
    grants = info["service_grants"]
    require(not grants["source"] and not grants["target"], "Unexpected service grants")
    if role == "controller":
        require(
            len(connected) == 1
            and connected[0]["provider"] == "box"
            and connected[0]["id"] == fly.connection()["connection"],
            "Controller grants changed",
        )
    else:
        require(not connected, "Worker can access connectors")
    return {"connected": len(connected), "service_grants": 0}


def stage(fly: Fly, role: str, *, runtime: dict[str, bytes] | None = None) -> None:
    require(role in ("template", "controller"), "Cannot deploy onto worker")
    grants(fly, role)
    code = runtime if runtime is not None else files(role == "controller")
    payload = {k: base64.b64encode(v).decode() for k, v in code.items()}
    actual = json.loads(
        fly.execute(role, "python3", "-c", STAGE, data=canonical(payload))
    )
    require(
        actual == {k: digest(v) for k, v in code.items()}, "Deployment digest mismatch"
    )
    fly.record(role + "-runtime", actual)


def isolation(fly: Fly, role: str) -> dict:

    access = grants(fly, role)
    rules = fly.get("sprites/" + fly.name(role) + "/policy/network")
    require(rules == DENY, "Worker egress policy is not deny-all")
    probe = json.loads(fly.execute(role, "python3", "-c", ISOLATION))
    require(
        probe["box"] in ("restricted", "available", "none")
        and probe["credential_vars"] is False
        and set(probe["dns"]) == {"api.box.com", "example.org"}
        and all(n in (-2, -3) for n in probe["dns"].values()),
        "Worker connectivity check failed",
    )
    return {**access, **probe, "network": rules}


def inspect_release(fly: Fly, origin: Path, *, reopen: bool = False) -> int:

    grants(fly, "controller")
    source = json.loads((origin / "rate4.json").read_bytes())
    params = {
        **fly.connection(),
        **json.loads((origin / "folders.json").read_bytes()),
        "pins": source["files"],
        "report_path": "Report.xlsx",
        "approved_zip": source["zip_sha256"],
    }
    if reopen:
        params["release"] = fly.read("review")["release"]
    output = fly.execute(
        "controller",
        "/bin/sh",
        "-ec",
        "cd /home/sprite/fornivo && python3 -m fornivo.live_box",
        data=canonical(params),
        seconds=120,
    )
    view = json.loads(output)
    archive = base64.b64decode(view.pop("archive"), validate=True)
    require(
        archive == (origin / "rate4.zip").read_bytes()
        and digest(archive) == source["zip_sha256"]
        and view["scope_approved"] is True
        and view["currentness"] == "CURRENT"
        and set(view["statuses"]) == {200},
        "Original or approved ZIP changed",
    )
    if reopen:
        require(
            view["identity"] == fly.read("review")["identity"]
            and view["release"] == params["release"],
            "Reopened different release",
        )
    else:
        write_once(fly.folder / "rate4.zip", archive)
    fly.record("return" if reopen else "review", view)
    return len(view["downloads"])
