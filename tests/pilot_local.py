"""Loopback browser fixture. Mock the Fly network, calculate generated inputs only."""

import base64
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from waitress import create_server

from fornivo.box_cloud import App
from fornivo.box_session import Controller
from fornivo.budget_sample import BUDGET, budget
from fornivo.calculate import run
from fornivo.guidance import Guidance
from fornivo.pilot import Pilot
from fornivo.public import Web, application, pilot_tickets, sample_archives
from fornivo.release import digest
from fornivo.worker_api import Worker
from gate0.engine import compile_bridge
from gate0.fixture import REPORT, package


def mock_selection(account, key):
    if key == "2":
        return {
            "files": [
                {
                    "id": "10",
                    "name": "Fornivo-refresh-required.zip",
                    "size": 4200,
                    "version": "21",
                },
                {"id": "11", "name": "Verification.json", "size": 421, "version": "22"},
            ],
            "approval": "open:mock",
        }
    return None


def mock_reopen(account, folder, selection):
    assert folder == "2" and selection == mock_selection(account, folder)
    summary = Path("fornivo/web/demo.json").read_bytes()
    demo = json.loads(summary)
    r = demo["cases"]["rate4"]
    doc = {
        "engine": demo["engine"],
        "checked": r["observed"],
        "result": "REFRESH REQUIRED",
        "missing_source": demo["cases"]["missing"]["status"],
        "zip_sha256": r["zip"],
        "report_sha256": r["files"]["Report.xlsx"],
        "source_sha256": r["files"]["Inputs/Rates.xlsx"],
        "cells": [
            {
                "sheet": "Sheet1",
                "cell": "A1",
                "saved": "20",
                "on_open": "20",
                "after_refresh": "40",
            }
        ],
    }
    return {
        "archive": base64.b64encode(
            sample_archives(summary)["/example.zip"][1]
        ).decode(),
        "receipt": base64.b64encode(json.dumps(doc).encode()).decode(),
    }


def main():
    with TemporaryDirectory() as directory:
        root = Path(directory)
        tickets = pilot_tickets(root / "db", 4102444800)
        bridge = ""
        if os.environ.get("FORNIVO_CALC_TEST") == "1":
            compile_bridge(root)
            bridge = digest((root / "CalcProbe.class").read_bytes())

        samples = sample_archives(Path("fornivo/web/demo.json").read_bytes())

        def mock_transport(role, name, data):
            if name.endswith(".xlsx"):
                assert bridge and name in (REPORT, BUDGET)
                if name == BUDGET:
                    candidate = budget()
                    expected = (
                        candidate.report if role == "missing" else candidate.archive()
                    )
                else:
                    expected = (
                        package(4)[REPORT]
                        if role == "missing"
                        else samples["/example.zip"][1]
                    )
                if name == REPORT and role != "missing":
                    assert data in (expected, samples["/demo/rate3.zip"][1])
                else:
                    assert data == expected
                return run(root, name, data, role == "missing")
            return Worker(role).process({"HTTP_X_FILE": name}, data)["observation"]

        web = Web("https://example.org", Pilot(tickets, mock_transport, bridge))
        if os.environ.get("FORNIVO_BOX_TEST") == "mock":
            app = App("mock", "unused", "https://example.org/box/callback")
            account = Mock()
            account.folders.side_effect = lambda key, _: {
                "name": "All Files" if key == "0" else "My reports",
                "account": "Synthetic account",
                "folders": [{"id": "2", "name": "My reports"}] if key == "0" else [],
                "next": "",
            }
            account.save.return_value = {
                "folder": "77",
                "files": {"zip": {}, "guide": {}, "receipt": {}},
            }
            patch("fornivo.box_session.Reader", return_value=account).start()
            patch("fornivo.box_session.Account", return_value=account).start()
            patch("fornivo.box_session.selection", side_effect=mock_selection).start()
            patch("fornivo.box_session.reopen", side_effect=mock_reopen).start()
            patch.object(App, "exchange_code", return_value="mock").start()
            patch.object(App, "revoke").start()
            web.controller = Controller(app)
        if os.environ.get("FORNIVO_ASK_TEST") == "mock":
            web.guidance = Guidance(
                web.origin,
                tickets.deadline,
                Mock(
                    side_effect=lambda state, question: (
                        ["ceiling", "client"][len(question["observations"])]
                        if isinstance(question, dict)
                        else {
                            "@plan/safe": ["compare_versions", "check_delivery"],
                            "@plan/handoff": ["check_delivery", "draft_recipient_note"],
                            "Where should I look?": ["next"],
                            "What should I check and tell my client?": [
                                "next",
                                "impact",
                                "draft",
                            ],
                        }.get(question, ["impact", "recipient"])
                    )
                ),
            )
        service = application(web)
        server = create_server(service, host="127.0.0.1", port=0)
        web.origin = f"http://127.0.0.1:{server.effective_port}"
        if web.guidance:
            web.guidance.origin = web.origin
        print(web.origin, flush=True)
        server.run()


if __name__ == "__main__":
    main()
