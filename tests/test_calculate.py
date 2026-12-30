import hashlib
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fornivo.calculate import run
from fornivo.readback import decide
from fornivo.release import Readiness, prepare
from fornivo.scope import Blocked
from fornivo.snapshot import Snapshot
from gate0.engine import CALC, JAR, compile_bridge
from tests.samples import REPORT_PATH, rewrite, snapshot


class ReadbackTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        snapshot(self.root)
        path = self.root / REPORT_PATH
        data = rewrite(
            path.read_bytes(), {'<row r="5"><cell r="C5"': '<row r="8"><cell r="D8"'}
        )
        path.write_bytes(data)
        meta = self.root / "box.json"
        info = json.loads(meta.read_bytes())
        info["items"][2].update(
            size=len(data), sha1=hashlib.sha1(data, usedforsecurity=False).hexdigest()
        )
        meta.write_text(json.dumps(info))
        self.plan = prepare(Snapshot(self.root), "10", REPORT_PATH)

    @unittest.skipUnless(
        CALC.exists() and JAR.exists() and Path("/usr/bin/javac").exists(),
        "Local LibreOffice and JDK required",
    )
    def test_real_calc_generated_only(self):
        compile_bridge(self.root)
        missing = run(self.root, REPORT_PATH, self.plan.report, True)
        bundle = run(self.root, REPORT_PATH, self.plan.archive(), False)

        def result():
            return decide(self.plan.manifest, missing, bundle, bundle["bridge"])

        self.assertEqual(result()["readiness"], Readiness.REFRESH_REQUIRED)
        cell = bundle["full_update_calculate_all"]["cells"][0]
        self.assertEqual(cell["value"], 30)
        self.assertEqual(bundle["initial"]["cells"][0]["display"], "20")
        for field, value in (
            ("linked", 2),
            ("formula", "=30"),
            ("value", 20),
            ("error", 1),
        ):
            with patch.dict(cell, {field: value}), self.assertRaises(Blocked):
                result()
        with (
            patch.dict(missing, {"payload": bundle["payload"]}),
            self.assertRaises(Blocked),
        ):
            result()

    def test_absent_cached_cell_cannot_pass(self):
        with (
            patch("fornivo.calculate.engine_version", return_value="test"),
            patch(
                "fornivo.calculate.probe",
                return_value=(1, "null\t3\t1\t0\t#REF!\t=0\n", 0),
            ),
            self.assertRaises(Blocked),
        ):
            run(self.root, REPORT_PATH, self.plan.report, True)
