"""Test-only transport. No calls to Fly, Box or a calculation engine."""

import unittest
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

from fornivo.controller import Isolation, TransportResult, rehearse
from fornivo.ledger import Ledger
from fornivo.release import Readiness
from fornivo.scope import Blocked
from fornivo.snapshot import Snapshot
from fornivo.workflow import Releases
from tests.samples import REPORT_PATH, snapshot


class MockTransport:
    mode = "MOCK"

    def __init__(self, **override):
        self.override = override
        self.jobs = []
        self.closed = []
        self.active = False
        self.timeout = False
        self.wrong_hash = False

    @contextmanager
    def fork(self, template, checkpoint):
        if self.active:
            raise AssertionError("Concurrent mock worker")
        self.active = True
        info = Isolation(
            f"mock-{len(self.jobs)}", template, checkpoint, True, True, True, 0
        )
        self.isolation = replace(info, **self.override)
        try:
            yield self
        finally:
            self.closed.append(self.isolation.worker)
            self.active = False

    def run(self, job, *, timeout_seconds):
        self.jobs.append(job)
        if self.timeout:
            raise TimeoutError
        return TransportResult(
            self.isolation.worker,
            "bad" if self.wrong_hash else job.sha256,
            "MISSING_SOURCE" if job.case == "missing" else "OBSERVED",
        )


class MockControllerTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        path = Path(temp.name)
        snapshot(path)
        ledger = Ledger(path / "private.sqlite")
        self.addCleanup(ledger.close)
        self.service = Releases(ledger, Snapshot(path))
        view = self.service.review(REPORT_PATH)
        self.key = view.record.id
        m = view.record.manifest
        self.service.scope(self.key, m.identity, m.paths)
        self.report = (path / REPORT_PATH).read_bytes()

    def dispatch(self, transport):
        return rehearse(self.service, self.key, transport, "template", "v8")

    def test_mock_forks_are_serial_and_cannot_grant_readiness(self):
        transport = MockTransport()
        result = self.dispatch(transport)
        self.assertEqual(transport.closed, ["mock-0", "mock-1"])
        self.assertEqual(
            [j.payload for j in transport.jobs], [self.report, result.record.archive]
        )
        self.assertEqual(result.readiness, Readiness.UNVERIFIED)
        self.assertIsNone(result.proof)
        self.assertEqual(
            sum(e["kind"] == "MOCK_OBSERVATION" for e in result.record.events), 2
        )
        with self.assertRaises(Blocked):
            self.service.approve_export(result)

    def test_fail_before_dispatch_for_grants_or_wrong_checkpoint(self):
        for option in (
            {"egress_denied": False},
            {"box_denied": "false"},
            {"usable_grants": False},
            {"ephemeral": 1},
            {"box_denied": False},
            {"usable_grants": 1},
            {"checkpoint": "v7"},
        ):
            transport = MockTransport(**option)
            with self.assertRaises(Blocked):
                self.dispatch(transport)
            self.assertEqual(transport.jobs, [])
            record = self.service.ledger.read(self.key)
            self.assertEqual(record.events[-1]["kind"], "MOCK_FAILURE")
            self.assertFalse(transport.active)

    def test_no_real_transport_or_unapproved_dispatch(self):
        transport = MockTransport()
        transport.mode = "LIVE"
        with self.assertRaises(Blocked):
            self.dispatch(transport)
        self.service.decline(self.key)
        with self.assertRaises(Blocked):
            self.dispatch(MockTransport())

    def test_failures_release_worker_and_do_not_authorize_export(self):
        transport = MockTransport()
        transport.timeout = True
        with self.assertRaises(TimeoutError):
            self.dispatch(transport)
        transport.timeout = False
        transport.wrong_hash = True
        with self.assertRaises(Blocked):
            self.dispatch(transport)
        with self.assertRaises(Blocked):
            self.dispatch(MockTransport(worker="same"))
        self.assertFalse(transport.active)
        self.assertFalse(self.service.open(self.key).export_approved)
