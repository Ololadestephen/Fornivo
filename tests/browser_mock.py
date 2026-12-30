"""Loopback UI test only. No real Box or Fly calls."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fornivo.box_oauth import Login
from fornivo.release import Readiness
from fornivo.snapshot import Snapshot
from fornivo.workspace import LocalServer
from tests.samples import snapshot


def simulated_proof(fly, record):
    return {
        "engine": "Mock LibreOffice",
        "readiness": Readiness.REFRESH_REQUIRED,
        "bundle": {
            "initial": {"cells": [{"display": "20"}]},
            "full_update_calculate_all": {"cells": [{"display": "30"}]},
        },
    }


if __name__ == "__main__":
    with TemporaryDirectory() as temp:
        root = Path(temp)
        snapshot(root)
        reader = Snapshot(root)
        reader.account = "123"
        with (
            LocalServer(None, 0, root=root / "private") as server,
            patch("fornivo.desk.verify", simulated_proof),
            patch(
                "fornivo.box_oauth.request",
                return_value=b'{"access_token":"mock","token_type":"bearer","expires_in":60}',
            ),
            patch("fornivo.box_oauth.PersonalBox", return_value=reader),
        ):
            server.desk.login = Login("", "", server.desk.login.callback)
            server.desk.cli = Path(__file__)
            print("http://" + server.host, flush=True)
            server.serve_forever()
