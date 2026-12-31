"""Build role-specific source manifests locally, without contacting a provider."""

import sys
from importlib.metadata import distribution
from pathlib import Path

from fornivo.fresh import runtime
from fornivo.public import ASSETS
from fornivo.release import canonical, digest
from fornivo.scope import require

WEB_ONLY = (
    "budget_sample",
    "guidance",
    "inquiry",
    "near",
    "box_bridge",
    "box_cloud",
    "box_endpoints",
    "box_session",
    "box_transfer",
    "box_reopen",
    "box_launch",
    "delivery",
    "pilot",
    "public",
    "readback",
    "uploads",
    "workflow",
    "ledger",
    "evidence",
)
ENGINE_ONLY = ("fornivo/calculate.py", "gate0/engine.py", "gate0/CalcProbe.java")


def bundle(role: str) -> dict[str, bytes]:
    require(role in ("web", "missing", "replay"), "Unknown deployment role.")
    files = runtime()
    modules = ["http_service", "tables"]
    if role == "web":
        for key in ENGINE_ONLY:
            del files[key]
        modules.extend(WEB_ONLY)
        for asset in ASSETS:
            path = Path("fornivo/web") / asset
            files[str(path)] = path.read_bytes()
    else:
        modules.append("worker_api")
    for module in modules:
        path = Path("fornivo") / (module + ".py")
        files[str(path)] = path.read_bytes()
    server = distribution("waitress")
    require(server.version == "3.0.2", "Install the pinned HTTP runtime.")
    for member in server.files or ():
        if member.parent == Path("waitress") and member.suffix == ".py":
            files[str(member)] = member.read_binary()
    require("waitress/server.py" in files, "Missing server module.")
    return files


def manifest(role: str) -> dict[str, str]:
    return {key: digest(data) for key, data in bundle(role).items()}


if __name__ == "__main__":
    print(canonical(manifest(sys.argv[1])).decode())
