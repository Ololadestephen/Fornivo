const {
  runTools,
  inspectSelection,
  investigateReceipt,
} = require("./agent/controller.js");
const test = require("node:test"),
  assert = require("node:assert/strict");
const example = require("./budget.json");
test("Goal and findings select different tools and new evidence expands the plan just once", () => {
  const tools = {
    compare_versions: () => ({ drift: true }),
    trace_discrepancy: () => ({ risk: true }),
    inspect_control: () => ({}),
    check_delivery: () => ({}),
    draft_recipient_note: () => ({}),
  };
  const steps = (options) => runTools(options, tools).steps.map((s) => s.tool);
  assert.deepEqual(steps({ goal: "current" }), [
    "compare_versions",
    "trace_discrepancy",
    "inspect_control",
    "check_delivery",
  ]);
  assert.deepEqual(steps({ goal: "handoff" }), [
    "check_delivery",
    "draft_recipient_note",
  ]);
  assert.deepEqual(steps({ goal: "safe", table: true }), [
    "check_delivery",
    "draft_recipient_note",
  ]);
  assert.deepEqual(
    steps({
      goal: "explain",
      proposed: ["compare_versions", "trace_discrepancy"],
    }),
    [
      "compare_versions",
      "trace_discrepancy",
      "inspect_control",
      "check_delivery",
    ],
  );
  for (const proposed of [
    ["download"],
    ["__proto__"],
    ["check_delivery", "check_delivery"],
    ["trace_discrepancy"],
    [{}],
    ["draft_recipient_note", "compare_versions"],
  ]) {
    const result = runTools({ goal: "safe", proposed, table: true }, tools);
    assert.equal(result.model, false);
    assert.deepEqual(
      result.steps.map((s) => s.tool),
      ["check_delivery", "draft_recipient_note"],
    );
  }
});
test("A history-only goal can finish before a paid calculation", async () => {
  const result = await inspectSelection("current", example.selection, {
    kind: "review",
  });
  assert.equal(result.pause, true);
  assert.match(result.steps[0], /No comparable/);
  const exact = await inspectSelection("safe", example.selection, {
    kind: "reuse",
  });
  assert.equal(exact.pause, true);
  assert.equal(
    (await inspectSelection("handoff", example.selection, { kind: "recheck" }))
      .pause,
    false,
  );
});
test("Drafting never bypasses delivery checks and AI suggestions cannot overrule a hold", () => {
  const receipt = structuredClone(example),
    { selection, result: r } = receipt;
  const [report, source] = selection.files;
  r.missing.payload = report.sha256;
  Object.assign(r.bundle, {
    engine: r.engine,
    status: "CALCULATED",
    payload: selection.archive,
  });
  const doc = {
    checked: receipt.checked,
    result: r.readiness,
    zip_sha256: selection.archive,
    report_sha256: report.sha256,
    source_sha256: source.sha256,
    engine: r.engine,
    missing_source: r.missing.status,
    cells: [
      { ...selection.checks[0], on_open: "85000", after_refresh: "92500" },
    ],
  };
  const args = {
    selection,
    receipt,
    advice: { kind: "review" },
    goal: "explain",
    proposed: ["draft_recipient_note"],
    delivery: { archive: selection.archive, receipt: JSON.stringify(doc) },
  };
  const result = investigateReceipt(args);
  assert.equal(result.assessment.kind, "hold");
  assert.match(result.draft, /85000.*92500/);
  assert.equal(result.model, true);
  doc.cells[0].after_refresh = "85000";
  args.delivery.receipt = JSON.stringify(doc);
  assert.throws(() => investigateReceipt(args), /does not match/);
});

const {
  executeInvestigation,
  reviewSteps,
  nextSteps,
} = require("./agent/workspace.js");
test("A failed worker stops the investigation once and untrusted details render as text", async () => {
  const phase = { textContent: "" };
  let attempts = 0;
  await assert.rejects(
    executeInvestigation({
      phase,
      selection: example.selection,
      verify: async () => {
        attempts++;
        throw Error("failed worker");
      },
    }),
    /failed worker/,
  );
  assert.equal(attempts, 1);
  assert.match(phase.textContent, /No automatic retry/);
  const step = { tool: "compare_versions", detail: "<b>untrusted</b>" };
  assert.ok(
    reviewSteps({ goal: "current", steps: [step] }).includes(
      "&lt;b&gt;untrusted",
    ),
  );
  assert.ok(
    nextSteps({ goal: "current", steps: [step.detail], pause: true }).includes(
      "&lt;b&gt;untrusted",
    ),
  );
});
