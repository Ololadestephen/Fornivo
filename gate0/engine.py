"""Isolated Calc process observations for generated Gate 0 workbooks only."""

import os
import subprocess
import sys
from dataclasses import dataclass
from html import escape
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from uuid import uuid4

from gate0.fixture import SOURCE, hashes, package, stage, write_once

MS_PER_SECOND = 1000
if sys.platform == "darwin":
    OFFICE = Path("/Applications/LibreOffice.app/Contents")
    CALC = OFFICE / "MacOS/soffice"
    JAR = OFFICE / "Resources/java/libreoffice.jar"
    NATIVE = OFFICE / "Frameworks"
else:
    CALC = Path("/usr/bin/soffice")
    NATIVE = Path("/usr/lib/libreoffice/program")
    JAR = NATIVE / "classes/libreoffice.jar"


@dataclass(frozen=True)
class Observation:
    worker: str
    pid: int
    refresh: bool
    linked_value: float
    formula: str
    value: float
    display: str
    error: int
    elapsed_ms: int
    macos_task_policy_warnings: int


def compile_bridge(classes: Path) -> str:
    subprocess.run(
        [
            "/usr/bin/javac",
            "-Xlint:all",
            "-Werror",
            "-cp",
            JAR,
            "-d",
            classes,
            Path(__file__).with_name("CalcProbe.java"),
        ],
        check=True,
        timeout=30,
    )
    return engine_version()


def engine_version() -> str:
    return subprocess.check_output([CALC, "--version"], text=True, timeout=10).strip()


def configure_refresh(profile: Path, inputs: Path) -> None:
    # Use only inside an isolated worker or with generated test fixtures.
    user = profile / "user"
    user.mkdir(parents=True)
    config = (
        '<oor:items xmlns:oor="http://openoffice.org/2001/registry">'
        '<item oor:path="/org.openoffice.Office.Common/Security/Scripting">'
        '<prop oor:name="SecureURL" oor:op="fuse">'
        f"<value><it>{escape(inputs.as_uri())}</it></value></prop></item></oor:items>"
    )
    write_once(user / "registrymodifications.xcu", config.encode())


def probe(
    classes: Path,
    inputs: Path,
    profile: Path,
    worker: str,
    refresh: bool,
    selection: tuple[str, ...] = (),
) -> tuple[int, str, int]:
    pipe = f"pipe,name=fornivo{worker}"
    cmd = [
        CALC,
        f"-env:UserInstallation={profile.as_uri()}",
        "--headless",
        "--norestore",
        "--nodefault",
        "--nofirststartwizard",
        f"--accept={pipe};urp;StarOffice.ComponentContext",
    ]
    bridge = [
        "/usr/bin/java",
        f"-Djava.library.path={NATIVE}",
        "-cp",
        f"{classes}:{JAR}",
        "CalcProbe",
        f"fornivo{worker}",
        "refresh" if refresh else "initial",
        *selection,
    ]
    env = {
        key: os.environ[key] for key in ("HOME", "TMPDIR", "LANG") if key in os.environ
    }
    env["PATH"] = "/usr/bin:/bin"
    with subprocess.Popen(cmd, cwd=inputs, env=env, stderr=subprocess.PIPE) as process:
        try:
            output = subprocess.check_output(
                bridge, cwd=inputs, env=env, text=True, timeout=25
            )
            _, diagnostics = process.communicate(timeout=6)
            if process.returncode:
                raise RuntimeError("Calc did not exit cleanly")
            lines = diagnostics.splitlines()
            if any(
                b"Task policy set failed: 4 ((os/kern) invalid argument)" not in line
                for line in lines
            ):
                raise RuntimeError("Unexpected Calc diagnostics require review")
            return process.pid, output, len(lines)
        finally:
            if process.poll() is None:
                process.kill()


def observe(
    classes: Path,
    files: dict[str, bytes],
    *,
    rate: int | None,
    fresh: bool,
    refresh: bool,
) -> Observation:
    if refresh and rate is None:
        raise ValueError("Cannot refresh without the source")
    started = monotonic()
    worker = uuid4().hex
    if files != package(rate, fresh=fresh):
        raise ValueError("Only exact generated Gate 0 inputs are allowed")
    with TemporaryDirectory() as temp:
        root = Path(temp).resolve()
        inputs, profile = root / "inputs", root / "profile"
        stage(inputs, files)
        if any((inputs / name).read_bytes() != data for name, data in files.items()):
            raise ValueError("Staging changed the approved fixture")
        if refresh:
            configure_refresh(profile, inputs)
        pid, raw, warnings = probe(classes.resolve(), inputs, profile, worker, refresh)
        if hashes({name: (inputs / name).read_bytes() for name in files}) != hashes(
            files
        ):
            raise ValueError("Engine modified fixture")
        linked, kind, error, value, display, formula = raw.rstrip("\n").split("\t")
        target = (inputs / SOURCE).as_uri()
        if kind != "3" or formula != f"='{target}'#$Sheet1.A1*10":
            raise ValueError("Unexpected cell type, external link or formula")
        return Observation(
            worker,
            pid,
            refresh,
            float(linked),
            formula.replace(target, SOURCE),
            float(value),
            display,
            int(error),
            round((monotonic() - started) * MS_PER_SECOND),
            warnings,
        )
