const test = require("node:test"),
  assert = require("node:assert/strict");
const { checkHistory } = require("./agent/history.js");
const data = require("./demo.json");
test("Recorded impact requires the same report, distinct sources and a reproducible earlier ZIP", () => {
  assert.doesNotThrow(() => checkHistory(data));
  for (const alter of [
    (d) => (d.cases.rate4.files["Report.xlsx"] = "changed"),
    (d) => (d.cases.rate4.refreshed = "30"),
    (d) => (d.cases.rate4.source = 3),
    (d) => (d.cases.rate3.zip = d.cases.rate4.zip),
    (d) => (d.cases.replay.zip = d.cases.rate4.zip),
    (d) => (d.cases.replay.files["Inputs/Rates.xlsx"] = "other"),
    (d) => (d.connector_run.currentness_at_check = "UNKNOWN"),
    (d) => (d.cases.rate4.status = "VERIFIED"),
  ]) {
    const changed = structuredClone(data);
    alter(changed);
    assert.throws(() => checkHistory(changed));
  }
});
