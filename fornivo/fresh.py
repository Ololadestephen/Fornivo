"""Single-use Fly verification. Only the final two isolated forks see workbooks."""

import json
import secrets
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from fornivo.deployment import files, grants, isolation, stage
from fornivo.ledger import Record
from fornivo.readback import decide
from fornivo.release import canonical, digest
from fornivo.scope import require
from fornivo.sprites import DENY, POLICY, Fly, now
from fornivo.verification import lineage
from fornivo.workflow import state

ROLES = ("missing", "replay")
INSTALL = """set -eu
sudo apt-get -qq update > /tmp/install.log 2>&1
sudo env DEBIAN_FRONTEND=noninteractive apt-get -y -qq --no-install-recommends install libreoffice-calc libreoffice-java-common >> /tmp/install.log 2>&1
/usr/bin/soffice --version
test -r /usr/lib/libreoffice/program/classes/libreoffice.jar
"""
COMPILE = """cd /home/sprite/fornivo
/usr/bin/javac -Xlint:all -Werror -cp /usr/lib/libreoffice/program/classes/libreoffice.jar -d . gate0/CalcProbe.java
python3 -c 'import fornivo.calculate'
sha256sum CalcProbe.class
"""
START = 'cd /home/sprite/fornivo && exec python3 -m fornivo.calculate "$@"'


class ReleaseFly(Fly):
    """Personal OAuth keeps the controller on localhost. Fixture mode uses a pinned Fly controller."""

    def occupants(self, role: str) -> list[str]:
        fixture = "provider_account_sha256" in self.read("scope")
        require(
            role in ("template", *ROLES) or (fixture and role == "controller"),
            "Role outside approval",
        )
        expected = ["controller"] if fixture and role != "controller" else []
        if role in ROLES:
            expected.append("template")
        return expected

    def connection(self) -> dict[str, object]:
        if "provider_account_sha256" in self.read("scope"):
            return super().connection()
        connections = self.get("oauth/connections")["connections"]
        require(
            all(
                c["access_policy"] == POLICY
                for c in connections
                if c["provider"] == "box"
            ),
            "A Fly Box grant could expose verifier data. Restrict it first.",
        )
        return {}


def new_run(
    cli: Path, root: Path, *, approved: bool, fixture_pin: str | None = None
) -> ReleaseFly:
    require(
        approved is True, "Approve the credit limit and cleanup before verification"
    )
    folder = root / ("fornivo-run-" + secrets.token_hex(4))
    folder.mkdir(mode=0o700, parents=True)
    fly = ReleaseFly(cli, folder)
    scope = {
        "time": now(),
        "budget_cents": 50,
        "upgrade": False,
        "cleanup_approved": True,
    }
    if fixture_pin:
        scope["provider_account_sha256"] = fixture_pin
    fly.record("scope", scope)
    return fly


@contextmanager
def resource(fly: ReleaseFly, role: str) -> Iterator[dict]:
    require(
        not (fly.folder / (role + "-intent.json")).exists(), "Run already dispatched"
    )
    try:
        yield fly.provision(role)
    finally:
        if (fly.folder / (role + "-created.json")).is_file():
            if not (fly.folder / (role + "-receipt.json")).exists():
                fly.record(role + "-failure", {"time": now(), "stage": role})
            fly.retire(role)


def runtime() -> dict[str, bytes]:
    allowed = {
        f"fornivo/{name}.py"
        for name in ("__init__", "box", "scope", "opc", "formatting", "xlsx", "release")
    }
    data = {
        name: blob
        for name, blob in files(True).items()
        if name in allowed or name.startswith("defusedxml/")
    }
    data["fornivo/calculate.py"] = Path(__file__).with_name("calculate.py").read_bytes()
    for name in ("__init__.py", "engine.py", "fixture.py", "CalcProbe.java"):
        data["gate0/" + name] = files(False)["gate0/" + name]
    return data


def build(fly: ReleaseFly) -> str:
    role = "template"
    grants(fly, role)
    version = fly.execute(role, "/bin/sh", "-c", INSTALL, seconds=180).decode().strip()
    require(version.startswith("LibreOffice "), "Calc installation failed")
    name = fly.name(role)
    fly.command(
        "network-policy", "set", name, "--yes", "--file", "-", data=canonical(DENY)
    )
    access = isolation(fly, role)
    stage(fly, role, runtime=runtime())
    bridge = fly.execute(role, "/bin/sh", "-ec", COMPILE).decode().split()[0]
    created = fly.command(
        "checkpoint", "create", "-s", name, "--comment", "Fornivo isolated Calc runtime"
    )
    checks = fly.get("sprites/" + name + "/checkpoints")
    require(
        created["sprite"] == name
        and any(c["id"] == created["checkpoint"] for c in checks),
        "Checkpoint not confirmed",
    )
    fly.record("checkpoint", {"id": created["checkpoint"]})
    fly.record(
        "template-receipt",
        {
            "time": now(),
            "version": version,
            "bridge": bridge,
            "isolation": access,
            "runtime": fly.read("template-runtime"),
        },
    )
    return bridge


def measure(
    fly: ReleaseFly, role: str, record: Record, payload: bytes
) -> dict[str, object]:
    m = record.manifest
    require(
        digest(payload) == (m.report.sha256 if role == "missing" else m.archive_sha256),
        "Changed payload",
    )
    with resource(fly, role) as info:
        trace = lineage(
            fly,
            role,
            info,
            fly.detail("template"),
            fly.inventory(),
            parents=tuple(fly.occupants(role)),
            cases=ROLES,
        )
        access = isolation(fly, role)
        fly.record(role + "-lineage", trace)
        data = fly.execute(
            role,
            "/bin/sh",
            "-ec",
            START,
            "worker",
            role,
            m.report.path,
            digest(payload),
            data=payload,
            seconds=100,
        )
        result = json.loads(data)
        fly.record(
            role + "-receipt",
            {
                "time": now(),
                "isolation": access,
                "observation": result,
                "manifest": m.identity,
                "lineage": trace,
            },
        )
        require(
            result["engine"] == fly.read("template-receipt")["version"],
            "Changed engine",
        )
        return result


def verify(fly: ReleaseFly, record: Record) -> dict[str, object]:
    view = state(record)
    require(
        view.scope_approved
        and view.currentness == "CURRENT"
        and record.events[-1]["kind"] == "VERIFYING",
        "Fresh scope consent required",
    )
    m = record.manifest
    fly.record(
        "approval", {"release": record.id, "manifest": asdict(m), "head": record.head}
    )
    with ZipFile(BytesIO(record.archive)) as archive:
        report = archive.read(m.report.path)
    with resource(fly, "template"):
        bridge = build(fly)
        missing = measure(fly, "missing", record, report)
        bundle = measure(fly, "replay", record, record.archive)
        proof = decide(m, missing, bundle, bridge)
    proof.update(
        run=fly.folder.name,
        workers=[fly.read(role + "-receipt")["lineage"] for role in ROLES],
        isolation=[fly.read(role + "-receipt")["isolation"] for role in ROLES],
        time=now(),
    )
    fly.record("proof", proof)
    fly.record("billing-after", fly.billing())
    return proof
