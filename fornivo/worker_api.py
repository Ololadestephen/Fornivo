"""One fixed role per private Sprite. No upload names in the command string."""

import json
import os
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.parse import unquote

from fornivo.http_service import Service, serve
from fornivo.release import digest
from fornivo.scope import require, workbook_path
from fornivo.tables import check_table


def calculate(role: str, report: str, data: bytes) -> dict[str, object]:
    workbook_path(report)
    with TemporaryDirectory(dir="/dev/shm") as folder:
        env = {
            "HOME": folder,
            "LANG": "C.UTF-8",
            "PATH": "/usr/bin:/bin",
            "TMPDIR": folder,
        }
        with subprocess.Popen(
            [
                sys.executable,
                "-B",
                "-m",
                "fornivo.calculate",
                role,
                report,
                digest(data),
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=env,
            start_new_session=True,
        ) as process:
            try:
                output, _ = process.communicate(data, timeout=65)
            except subprocess.TimeoutExpired as exc:
                os.killpg(process.pid, signal.SIGKILL)
                raise TimeoutError("Calc time limit reached.") from exc
            require(process.returncode == 0, "Calc could not verify this report.")
            return json.loads(output)


class Worker:
    routes = ("/check",)

    def __init__(self, role: str):
        require(role in ("missing", "replay"), "Unknown role.")
        self.role = role

    def process(self, env: dict[str, str], data: bytes) -> dict[str, object]:
        name = unquote(env["HTTP_X_FILE"], errors="strict")
        if name.lower().endswith((".csv", ".tsv")):
            result = check_table(name, data, packed=self.role == "replay")
        else:
            result = calculate(self.role, name, data)
        return {"role": self.role, "observation": result}


if __name__ == "__main__":
    serve(Service(Worker(sys.argv[1])), 8081)
