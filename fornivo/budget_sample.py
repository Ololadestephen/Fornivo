"""Build only the synthetic operations budget, never read user workbooks."""

from io import BytesIO
from zipfile import ZipFile, ZipInfo

from fornivo.uploads import resolve
from gate0.fixture import FORMULA, REPORT, SOURCE, package

BUDGET = "Department.xlsx"
COSTS = "Planning/Staffing.xlsx"


def _sheet(template: bytes, replacements: dict[str, str]) -> bytes:
    out = BytesIO()
    with ZipFile(BytesIO(template)) as original, ZipFile(out, "w") as updated:
        for name in original.namelist():
            xml = original.read(name).decode()
            for old, new in replacements.items():
                xml = xml.replace(old, new)
            entry = ZipInfo(name)
            entry.create_system = 3
            updated.writestr(entry, xml.encode())
    return out.getvalue()


def budget():
    # Staffing plus a fixed 10,000 operating allowance. The saved source was 75,000.
    templates = package(4)
    report = _sheet(
        templates[REPORT],
        {
            SOURCE: COSTS,
            FORMULA: "[1]Payroll!D8+10000",
            'name="Sheet1"': 'name="Operations"',
            'val="Sheet1"': 'val="Payroll"',
            '<row r="1"><cell r="A1"': '<row r="8"><cell r="D8"',
            '<row r="1"><c r="A1"': '<row r="6"><c r="C6"',
            "<v>2</v>": "<v>75000</v>",
            "<v>20</v>": "<v>85000</v>",
        },
    )
    source = _sheet(
        templates[SOURCE],
        {
            'name="Sheet1"': 'name="Payroll"',
            '<row r="1"><c r="A1"': '<row r="8"><c r="D8"',
            "<v>4</v>": "<v>82500</v>",
        },
    )
    return resolve({BUDGET: report, COSTS: source}, packed=True)
