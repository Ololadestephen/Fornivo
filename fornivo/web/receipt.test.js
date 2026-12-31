const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const demo = require("./demo.json");
const { checkPair, sha256, readReceipt } = require("./receipt.js");
const generate = (script) => execFileSync("python3", ["-c", script]);
const archive = (rate) =>
  new Blob([
    generate(
      "from fornivo.public import sample_archives;import sys,pathlib;sys.stdout.buffer.write(sample_archives(pathlib.Path('fornivo/web/demo.json').read_bytes())['" +
        (rate === 3 ? "/demo/rate3.zip" : "/example.zip") +
        "'][1])",
    ),
  ]);
function receipt(rate) {
  const r = demo.cases["rate" + rate];
  return {
    checked: r.observed,
    engine: demo.engine,
    result: "REFRESH REQUIRED",
    missing_source: demo.cases.missing.status,
    zip_sha256: r.zip,
    report_sha256: r.files["Report.xlsx"],
    source_sha256: r.files["Inputs/Rates.xlsx"],
    cells: [
      {
        sheet: "Sheet1",
        cell: "A1",
        saved: String(r.saved),
        on_open: r.opened,
        after_refresh: r.refreshed,
      },
    ],
  };
}
const documentOf = (value) => new Blob([JSON.stringify(value)]);
test("Recipient checks both stored XLSX members and blocks changed ZIPs or receipt pins", async () => {
  const zip = archive(3),
    doc = receipt(3);
  const match = await checkPair(zip, documentOf(doc));
  assert.equal(match.status, "REFRESH REQUIRED");
  assert.equal(match.files[1].name, "Inputs/Rates.xlsx");
  await assert.rejects(checkPair(archive(4), documentOf(doc)), /ZIP mismatch/);
  await assert.rejects(
    checkPair(zip, documentOf({ ...doc, source_sha256: "a".repeat(64) })),
    /differs/,
  );
  const broken = zip.slice(0, 30);
  await assert.rejects(
    checkPair(broken, documentOf({ ...doc, zip_sha256: await sha256(broken) })),
    /complete/,
  );
  for (const change of [
    { result: "PASS" },
    { engine: "Excel" },
    { cells: [] },
    { missing_source: "OK" },
    { cells: [...doc.cells, ...doc.cells] },
  ])
    assert.throws(
      () => readReceipt(JSON.stringify({ ...doc, ...change })),
      /incomplete/,
    );
});
test("Full workspace and Box table receipts round trip with real pilot output and local table workers", async () => {
  const example = JSON.parse(
    generate(`import json, tempfile,base64
from pathlib import Path
from fornivo.pilot import Pilot,Tickets
from tests.test_pilot import mock_worker
with tempfile.TemporaryDirectory() as tmp:
 p=Pilot(Tickets(Path(tmp)/"db",1,4102444800),mock_worker,"")
 args=([{"name":"sales.csv","size":3}],b"a,b")
 t=p.handle("review",*args)
 v=p.handle("verify",*args,t["ticket"],"verify")
 z=p.handle("download",*args,v["ticket"],"export")
 print(json.dumps([base64.b64encode(z).decode(),v["receipt"],json.loads(v["delivery"]["receipt"])]))`),
  );
  const [data, full, short] = example;
  const zip = new Blob([Buffer.from(data, "base64")]);
  const a = await checkPair(zip, documentOf(full));
  assert.deepEqual(a, await checkPair(zip, documentOf(short)));
  assert.equal(a.table.columns, 2);
  full.result.replay.payload = "bad";
  await assert.rejects(checkPair(zip, documentOf(full)), /incomplete/);
});
