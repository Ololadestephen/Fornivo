"""Loopback integration test. Box HTTPS and Fly transport stay offline."""

import json
import os
from dataclasses import asdict
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from zipfile import ZipFile

from fornivo.box_oauth import API, Login
from fornivo.calculate import run
from fornivo.readback import decide
from fornivo.release import Readiness
from fornivo.snapshot import Snapshot
from fornivo.workspace import LocalServer
from gate0.engine import compile_bridge
from tests.samples import REPORT_PATH, SOURCE_PATH, calculation_sample


class MockBoxHTTPS:
    """Serve the generated pair using Box-shaped data, only at expected request paths."""

    def __init__(self, root: Path):
        self.reader = Snapshot(root)

    @staticmethod
    def item(row):
        obj = asdict(row)
        obj["parent"] = {"id": "0" if row.parent == "10" else row.parent}
        obj["type"] = obj.pop("kind")
        if obj.pop("version"):
            obj["file_version"] = {"id": row.version}
        return obj

    def __call__(self, host, path, limit, *, token="", form=None):
        if host != API:
            raise AssertionError("Unknown API host")
        if (
            path == "/oauth2/token"
            and form["code"] == "mock"
            and form["client_secret"] == "testsecret"
        ):
            return b'{"access_token":"mock","token_type":"bearer","expires_in":120}'
        if token != "mock" or form is not None:
            raise AssertionError("Missing or unexpected authorization")
        if path == "/2.0/users/me?fields=id":
            return b'{"id":"123"}'
        url = urlsplit(path)
        query = parse_qs(url.query)
        _, _, kind, key, *suffix = url.path.split("/")
        if kind == "folders" and suffix == ["items"] and query["usemarker"] == ["true"]:
            rows = self.reader.page("10" if key == "0" else key, None).items
            return json.dumps(
                {"entries": [self.item(r) for r in rows], "next_marker": None}
            ).encode()
        if kind == "files":
            if suffix == ["content"]:
                return self.reader.download(key, query["version"][0], limit)
            if not suffix and "fields" in query:
                return json.dumps(self.item(self.reader.metadata(key))).encode()
        raise AssertionError("Unexpected mock Box request")


def simulated_proof(fly, record):
    return {
        "engine": "Mock LibreOffice",
        "readiness": Readiness.REFRESH_REQUIRED,
        "bundle": {
            "initial": {"cells": [{"display": "20"}]},
            "full_update_calculate_all": {"cells": [{"display": "30"}]},
        },
    }


def generated_calc(root: Path):
    compile_bridge(root)
    report, source = Path(REPORT_PATH).name, "Data Files/Scale.xlsx"
    generated = {
        report: (root / REPORT_PATH).read_bytes(),
        source: (root / SOURCE_PATH).read_bytes(),
    }

    def measure(fly, record):
        with ZipFile(BytesIO(record.archive)) as archive:
            contents = {name: archive.read(name) for name in archive.namelist()}
        if contents != generated or record.manifest.paths != (report, source):
            raise ValueError("Only generated test workbooks may use local Calc")
        missing = run(root, report, generated[report], True)
        bundle = run(root, report, record.archive, False)
        return decide(record.manifest, missing, bundle, bundle["bridge"])

    return measure


if __name__ == "__main__":
    with TemporaryDirectory() as temp:
        root = Path(temp)
        calculation_sample(root)
        verify = (
            generated_calc(root)
            if os.getenv("FORNIVO_CALC_TEST") == "1"
            else simulated_proof
        )
        with (
            LocalServer(None, 0, root=root / "private") as server,
            patch("fornivo.desk.verify", verify),
            patch("fornivo.box_oauth.request", MockBoxHTTPS(root)),
        ):
            server.desk.login = Login("", "", server.desk.login.callback)
            server.desk.cli = Path(__file__)
            print("http://" + server.host, flush=True)
            server.serve_forever()
