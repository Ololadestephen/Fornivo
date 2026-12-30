import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fornivo.calculate import run
from fornivo.delivery import GUIDE, RECEIPT, workbook_documents
from fornivo.readback import decide
from fornivo.release import Readiness, prepare
from fornivo.scope import Blocked
from fornivo.snapshot import Snapshot
from gate0.engine import CALC, JAR, compile_bridge
from tests.samples import REPORT_PATH, calculation_sample


class ReadbackTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        calculation_sample(self.root)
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
        delivery = workbook_documents(self.plan.manifest, result(), "test")
        files = delivery.files(self.plan.archive())
        self.assertEqual(files[delivery.filename], self.plan.archive())
        self.assertIn(b"REFRESH REQUIRED", files[GUIDE])
        self.assertIn(b"refresh trusted links", files[GUIDE])
        self.assertNotIn(b"profile", files[RECEIPT])
        self.assertNotIn(b"version", files[RECEIPT])
        self.assertEqual(json.loads(files[RECEIPT])["cells"][0]["after_refresh"], "30")
        with self.assertRaises(Blocked):
            delivery.files(b"substituted")
        with self.assertRaises(Blocked):
            workbook_documents(
                self.plan.manifest, {**result(), "readiness": "VERIFIED"}, "test"
            )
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

    @unittest.skipUnless(
        CALC.exists() and JAR.exists() and Path("/usr/bin/javac").exists(),
        "Local LibreOffice and JDK required",
    )
    def test_real_calc_fresh_pair_stays_at_thirty(self):
        calculation_sample(self.root, fresh=True)
        plan = prepare(Snapshot(self.root), "10", REPORT_PATH)
        compile_bridge(self.root)
        missing = run(self.root, REPORT_PATH, plan.report, True)
        bundle = run(self.root, REPORT_PATH, plan.archive(), False)
        proof = decide(plan.manifest, missing, bundle, bundle["bridge"])
        self.assertEqual(proof["readiness"], Readiness.VERIFIED)
        self.assertEqual(plan.manifest.checks[0].saved, "30")
        delivery = workbook_documents(plan.manifest, proof, "test")
        self.assertEqual(delivery.filename, "Fornivo-verified.zip")
        self.assertNotIn("REFRESH REQUIRED", delivery.guide)
        for mode in ("initial", "full_update_calculate_all"):
            self.assertEqual(bundle[mode]["cells"][0]["display"], "30")
        with self.assertRaises(Blocked):
            decide(self.plan.manifest, missing, bundle, bundle["bridge"])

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
