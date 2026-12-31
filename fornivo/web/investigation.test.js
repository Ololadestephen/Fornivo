const test = require("node:test");
const assert = require("node:assert/strict");
const data = require("./demo.json");
const { matchingDecision, quoteSteps } = require("./agent/cases.js");
const { investigate } = require("./agent/investigation.js");

test("Distinguish the risk on open from the change between rates", () => {
  const i = investigate(data);
  assert.deepEqual(
    [i.open, i.updated, i.gap, i.old, i.increase],
    ["$20,000", "$40,000", "$20,000", "$30,000", "$10,000"],
  );
  assert.match(i.decision, /Hold/);
  assert.match(i.handoff, /Refresh trusted links/);
  assert.match(i.dependency, /\$2,000.*Inputs\/Rates.xlsx.*\$3,000.*\$4,000/);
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

test("Replay the recorded topic selection with local figures and no model prose", () => {
  const { replayQuestion } = require("./agent/investigation.js");
  const result = investigate(data);
  const record = data.recorded_question;
  const answer = replayQuestion(record, result);
  const [client, versions, privacy] = answer.topics;
  assert.match(client.text, /\$40,000/);
  assert.match(versions.text, /\$30,000/);
  assert.match(privacy.text, /full workbooks/);
  for (const bad of [
    null,
    { ...record, category: "matched" },
    { ...record, question: "Other" },
    { ...record, topics: ["recipient", "approve", "privacy"] },
  ])
    assert.equal(replayQuestion(bad, result), null);
});

test("The matching release only applies to the separate control and its exact source", () => {
  const { readReceipt } = require("./receipt.js");
  const receipt = readReceipt(JSON.stringify(require("./matched.json")));
  assert.equal(matchingDecision(data, receipt).kind, "package");
  for (const patch of [
    { report: data.cases.rate3.files["Report.xlsx"] },
    { source: data.cases.rate4.files["Inputs/Rates.xlsx"] },
    { status: "REFRESH REQUIRED" },
    { cells: [{ ...receipt.cells[0], saved: "20" }] },
  ]) {
    assert.throws(() => matchingDecision(data, { ...receipt, ...patch }));
  }
});

test("A recorded change triggers the control and a draft only for the pinned release", () => {
  const i = investigate(data);
  const steps = quoteSteps(data, i);
  assert.deepEqual(
    steps.map((s) => s.tool),
    [
      "compare_versions",
      "trace_discrepancy",
      "inspect_control",
      "check_delivery",
      "draft_recipient_note",
    ],
  );
  assert.match(steps.at(-1).detail, /\$40,000/);
  const altered = structuredClone(data);
  altered.cases.missing.files["Report.xlsx"] = "0".repeat(64);
  assert.throws(() => quoteSteps(altered, i));
});
