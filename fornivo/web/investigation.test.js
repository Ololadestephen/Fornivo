const test = require("node:test");
const assert = require("node:assert/strict");
const data = require("./demo.json");
const { investigate } = require("./agent/investigation.js");

test("Distinguish the risk on open from the change between rates", () => {
  const i = investigate(data);
  assert.deepEqual(
    [i.open, i.updated, i.gap, i.old, i.increase],
    ["$20,000", "$40,000", "$20,000", "$30,000", "$10,000"],
  );
  assert.match(i.decision, /Hold/);
  assert.match(i.handoff, /Refresh trusted links/);
  assert.match(i.dependency, /Inputs\/Rates.xlsx/);
  assert.match(i.missing, /could not refresh/);
  assert.match(i.versions, /\$30,000 offline/);
});

test("Reject conflicting quote evidence before preparing any advice", () => {
  for (const change of [
    (d) => (d.cases.missing.refreshed = "40"),
    (d) => (d.cases.missing.files["Inputs/Rates.xlsx"] = "other"),
    (d) => (d.cases.missing.files["Report.xlsx"] = "other"),
    (d) => (d.cases.rate4.opened = "40"),
    (d) => (d.cases.rate3.saved = 30),
    (d) => (d.formula = "other"),
    (d) => (d.connector_run.recipient = "VERIFIED"),
    (d) => (d.connector_run.rate4_zip = d.cases.rate3.zip),
  ]) {
    const copy = structuredClone(data);
    change(copy);
    assert.throws(() => investigate(copy));
  }
});
