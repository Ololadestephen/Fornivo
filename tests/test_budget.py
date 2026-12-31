import json
import unittest
from types import SimpleNamespace

from fornivo.pilot import describe, prepare
from fornivo.public import assets
from fornivo.readback import validate_cell
from fornivo.release import digest


class BudgetExample(unittest.TestCase):
    def test_recorded_budget_and_source_pins(self):
        pages = assets(SimpleNamespace(deadline=4102444800), "https://example.org")
        data = json.loads(pages["/budget.json"][1])
        archive = pages["/demo/budget.zip"][1]
        job = prepare([{"name": "Department.zip", "size": len(archive)}], archive)
        self.assertEqual(job.archive(), archive)
        self.assertEqual(data["selection"], describe(job))
        self.assertEqual(digest(archive), data["selection"]["archive"])
        r = data["result"]
        self.assertEqual(r["readiness"], "REFRESH REQUIRED")
        self.assertEqual(r["missing"]["status"], "BLOCKED_MISSING_SOURCE")
        self.assertEqual(r["missing"]["initial"], r["bundle"]["initial"])
        (first,) = r["bundle"]["initial"]["cells"]
        (last,) = r["bundle"]["full_update_calculate_all"]["cells"]
        (check,) = job.manifest.checks
        self.assertEqual(
            (check.sheet, check.cell, check.source_sheet, check.source_cell),
            ("Operations", "C6", "Payroll", "D8"),
        )
        self.assertEqual((first["value"], last["value"]), (85000, 92500))
        self.assertFalse(validate_cell(job.manifest.source.path, check, first, last))
        for token in (b'"pid"', b'"profile"', b'"bridge"', b"file://", b"/Users/"):
            self.assertNotIn(token, pages["/budget.json"][1])
