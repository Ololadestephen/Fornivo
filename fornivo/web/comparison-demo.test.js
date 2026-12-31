const test = require("node:test"),
  assert = require("node:assert/strict");

const { quoteSteps } = require("./agent/cases.js");
const { investigate } = require("./agent/investigation.js");
const data = require("./demo.json");

test("The same technical hold permits different probes and drafts for different goals", async () => {
  const { recordedInquiry } = await import("./agent/compare-plans.js");
  const standard = quoteSteps(
    { ...data, recorded_plan: null },
    investigate(data),
  );
  assert.ok(standard.every((step) => !step.selected));
  assert.deepEqual(
    standard.map((step) => step.tool),
    [
      "compare_versions",
      "trace_discrepancy",
      "inspect_control",
      "check_delivery",
      "draft_recipient_note",
    ],
  );
  const [a, b] = await Promise.all(
    data.investigations.cases.map((row) => recordedInquiry(data, row)),
  );
  assert.deepEqual(
    a.steps.map((s) => s.action),
    ["versions", "source"],
  );
  assert.deepEqual(
    b.steps.map((s) => s.action),
    ["missing", "impact"],
  );
  assert.equal(a.action, "supplier");
  assert.equal(b.action, "recipient");
  assert.deepEqual(a.bound, b.bound);
  assert.equal(a.bound.outcome, "over");
  assert.match(a.note, /effective|took effect/);
  assert.match(b.note, /trusted links/);
  assert.equal(investigate(data).kind, "hold");
});
test("Reject stale recordings, invented findings, and unauthorized actions", async () => {
  const { recordedInquiry } = await import("./agent/compare-plans.js");
  for (const alter of [
    (row) => row.turns.pop(),
    (row) => (row.turns[2].seen[1] = "source:same"),
    (row) => (row.turns[1].action = "approve"),
    (row) => (row.turns[2].action = "client"),
  ]) {
    const row = structuredClone(data.investigations.cases[0]);
    alter(row);
    await assert.rejects(recordedInquiry(data, row));
  }
  const other = structuredClone(data);
  other.cases.rate4.zip = "1".repeat(64);
  other.connector_run.rate4_zip = other.cases.rate4.zip;
  await assert.rejects(recordedInquiry(other, other.investigations.cases[0]));
});
