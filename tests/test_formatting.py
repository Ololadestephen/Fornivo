"""Synthetic workbooks only. Re-save the source, never the linked report."""

import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from fornivo.calculate import run
from fornivo.opc import MIME, REL, SHEET
from fornivo.readback import decide
from fornivo.scope import Blocked
from fornivo.uploads import resolve, unpack
from fornivo.xlsx import inspect
from gate0.engine import CALC, JAR, compile_bridge
from gate0.fixture import REPORT, SOURCE, package
from tests.samples import rewrite


def styled(source):
    edge = f'<Relationship Id="Styles" Type="{REL}/styles" Target="styles.xml"/>'
    part = f'<Override PartName="/xl/styles.xml" ContentType="{MIME}styles+xml"/>'
    style = f'<styleSheet xmlns="{SHEET}"><cellXfs count="1"><xf numFmtId="2"/></cellXfs></styleSheet>'
    return rewrite(
        source,
        {
            "</Types>": part + "</Types>",
            'Target="worksheets/sheet1.xml"/>': 'Target="worksheets/sheet1.xml"/>'
            + edge,
            "<sheetData>": '<sheetViews><sheetView workbookViewId="0"/></sheetViews><cols><col min="1" max="1" width="10"/></cols><sheetData>',
            '<c r="A1"': '<c s="0" r="A1"',
        },
        {"xl/styles.xml": style.encode()},
    )


class FormattingTests(unittest.TestCase):
    def test_basic_styles_and_layout_roundtrip(self):
        inputs = package(4)
        for name in (SOURCE, REPORT):
            data = styled(inputs[name])
            self.assertEqual(
                inspect(data, source=name == SOURCE),
                inspect(inputs[name], source=name == SOURCE),
            )
            inputs[name] = data
        self.assertEqual(unpack(resolve(inputs, packed=True).archive()), inputs)

    def test_active_or_hidden_decorations_are_blocked(self):
        source = styled(package(4)[SOURCE])
        for before, after in [
            ("<col ", '<col hidden="true" '),
            ("<sheetView ", '<sheetView showFormulas="1" '),
            ("<sheetViews>", "<sheetViews><f>1</f>"),
            ("<cellXfs ", "<connections/><cellXfs "),
            ("<cellXfs ", '<numFmt numFmtId="165" formatCode=";;;"/><cellXfs '),
            ('numFmtId="2"', 'numFmtId="14"'),
            ('Target="styles.xml"', 'TargetMode="External" Target="styles.xml"'),
            ("<sheets>", '<extLst><ext uri="unknown"/></extLst><sheets>'),
            (
                "<sheets>",
                '<bookViews><workbookView visibility="hidden"/></bookViews><sheets>',
            ),
            ("<sheets>", "<workbookPr><definedNames/></workbookPr><sheets>"),
        ]:
            with self.subTest(change=after), self.assertRaises(Blocked):
                inspect(rewrite(source, {before: after}), source=True)
        with self.assertRaises(Blocked):
            inspect(
                rewrite(source, {}, {"xl/_rels/styles.xml.rels": b"<extra/>"}),
                source=True,
            )

    @unittest.skipUnless(
        CALC.exists() and JAR.exists() and Path("/usr/bin/javac").exists(),
        "Local Calc and JDK required",
    )
    def test_real_calc_resaved_source_and_unmodified_report(self):
        with TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            inputs = package(4)
            source = root / "Rates.xlsx"
            source.write_bytes(inputs[SOURCE])
            target = root / "out"
            target.mkdir()
            subprocess.run(
                [
                    CALC,
                    "-env:UserInstallation=" + (root / "private").as_uri(),
                    "--headless",
                    "--norestore",
                    "--convert-to",
                    "xlsx",
                    "--outdir",
                    str(target),
                    str(source),
                ],
                timeout=30,
                check=True,
                capture_output=True,
            )
            inputs[SOURCE] = (target / source.name).read_bytes()
            self.assertNotEqual(inputs[SOURCE], source.read_bytes())
            plan = resolve(inputs, packed=True)
            self.assertEqual(unpack(plan.archive()), inputs)
            compile_bridge(root)
            missing = run(root, REPORT, plan.report, True)
            replay = run(root, REPORT, plan.archive(), False)
            result = decide(plan.manifest, missing, replay, replay["bridge"])
            self.assertEqual(result["readiness"], "REFRESH REQUIRED")
            self.assertEqual(replay["initial"]["cells"][0]["display"], "20")
            self.assertEqual(
                replay["full_update_calculate_all"]["cells"][0]["display"], "40"
            )
