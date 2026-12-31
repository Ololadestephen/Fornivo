const test = require("node:test"),
  assert = require("node:assert/strict");
const {
  inquire,
  workbookFacts,
  constraint,
  recoverySteps,
} = require("./agent/probes.js");
const { quoteFacts } = require("./agent/quote-facts.js");
const data = require("./demo.json");
const facts = quoteFacts(data);
const goal = "Is the supplier asking for more?";
test("Recovery checks the previous display but never recommends releasing the old rate", () => {
  const plan = recoverySteps(facts, "30000", "supplier");
  assert.equal(plan.length, 3);
  assert.match(plan[1], /earlier displayed result matches.*confirm/);
  assert.match(plan[2], /higher amount.*hold/);
  for (const f of [
    { ...facts, prior: null },
    { ...facts, prior: { refresh: "$30,000" } },
  ])
    assert.equal(recoverySteps(f, "30000", "supplier").length, 2);
});
test("Without history even a changed cache proves no supplier increase", async () => {
  const f = { ...facts, prior: null, cached: "2000" };
  for (const action of ["recipient", "supplier", "stop", "history"])
    assert.match(
      recoverySteps(f, "30000", action)[0],
      /cannot prove.*trusted receipt/,
    );
  const decisions = ["source", "supplier"];
  const result = await inquire(f, "30000", goal, async () => ({
    action: decisions.shift(),
  }));
  assert.match(result.note, /opening cache.*earlier approved rate/);
  assert.doesNotMatch(result.note, /change took effect/);
});
test("model sees categories only and a changed result can change the investigation", async () => {
  const frames = [];
  const decide = async (frame) => {
    frames.push(frame);
    const [v, s] = frame.observations;
    return {
      action: !v
        ? "versions"
        : v === "versions:same"
          ? "stop"
          : !s
            ? "source"
            : "supplier",
    };
  };
  const result = await inquire(facts, "30000", goal, decide);
  assert.deepEqual(frames.at(-1), {
    goal,
    limit: true,
    history: true,
    observations: ["versions:up", "source:changed"],
  });
  assert.match(result.bound.detail, /\$10,000/);
  assert.match(result.note, /\$3,000.*\$4,000/);
  assert.equal(result.steps.length, 2);
  assert.equal(
    (
      await inquire(
        { ...facts, prior: { ...facts.prior, refresh: "40000" } },
        "30000",
        goal,
        decide,
      )
    ).action,
    "stop",
  );
});
test("even a valid model action needs evidence and may never grant export", async () => {
  for (const actions of [
    ["client"],
    ["supplier"],
    ["missing", "missing"],
    ["versions", "approve"],
    ["source", "impact", "ceiling"],
    ["constructor"],
    ["__proto__"],
  ]) {
    await assert.rejects(
      inquire(facts, "30000", goal, async () => ({ action: actions.shift() })),
    );
  }
  await assert.rejects(
    inquire(facts, "", goal, async () => ({ action: "source", send: true })),
  );
  await assert.rejects(
    inquire({ ...facts, prior: null }, "", goal, async () => ({
      action: "versions",
    })),
  );
  const actions = ["ceiling", "client"];
  await assert.rejects(
    inquire(facts, "40000", goal, async () => ({ action: actions.shift() })),
  );
});
test("decimal ceilings apply to the selected numeric output, independent of AI and formatting", () => {
  const receipt = require("./budget.json");
  const f = workbookFacts(receipt, { report: "wrong", cells: [] }, 0, 1);
  assert.equal(f.prior, null);
  assert.equal(constraint(f, "92500").outcome, "within");
  assert.match(constraint(f, "92499.99").detail, /by 0.01\./);
  assert.equal(constraint({ ...f, value: "1e30" }, "1").outcome, "unknown");
  assert.throws(() => constraint(f, "1,000"));
  assert.throws(() => constraint(f, "25xx"));
  assert.equal(constraint(f, ""), null);
});

test("The dollar conversion is limited to the pinned ten-day example", async () => {
  const { quoteFacts } = await import("./agent/quote-facts.js");
  const altered = structuredClone(data);
  altered.cases.replay.files["Report.xlsx"] = "2".repeat(64);
  assert.throws(() => quoteFacts(altered));
  const f = quoteFacts(data);
  assert.equal(f.format(f.prior.refresh), "$30,000");
  assert.equal(f.format(f.value), "$40,000");
  assert.equal(f.format(f.open), "$20,000");
});
