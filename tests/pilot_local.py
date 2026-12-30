"""Loopback browser fixture. Mock the Fly network, calculate generated inputs only."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory

from waitress import create_server

from fornivo.calculate import run
from fornivo.http_service import Service
from fornivo.pilot import Pilot, Tickets
from fornivo.public import Web, assets
from fornivo.release import digest
from fornivo.worker_api import Worker
from gate0.engine import compile_bridge
from gate0.fixture import REPORT, package


def main():
    with TemporaryDirectory() as directory:
        root = Path(directory)
        tickets = Tickets(root / "db", 5, 4102444800)
        public = assets(tickets, "https://example.org")
        bridge = ""
        if os.environ.get("FORNIVO_CALC_TEST") == "1":
            compile_bridge(root)
            bridge = digest((root / "CalcProbe.class").read_bytes())

        def mock_transport(role, name, data):
            if name.endswith(".xlsx"):
                expected = (
                    package(4)[REPORT]
                    if role == "missing"
                    else public["/example.zip"][1]
                )
                assert bridge and data == expected and name == REPORT
                return run(root, name, data, role == "missing")
            return Worker(role).process({"HTTP_X_FILE": name}, data)["observation"]

        web = Web("", Pilot(tickets, mock_transport, bridge))
        server = create_server(Service(web, public), host="127.0.0.1", port=0)
        web.origin = f"http://127.0.0.1:{server.effective_port}"
        print(web.origin, flush=True)
        server.run()


if __name__ == "__main__":
    main()
