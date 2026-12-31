const { releaseMemory } = require("./agent/memory.js");
const { assess } = require("./agent/assessment.js");
const test = require("node:test"),
  assert = require("node:assert/strict");
const sample = (value) => ({
  archive: "zip" + value,
  files: [
    { name: "Budget.xlsx", sha256: "a" },
    { name: "cost.xlsx", sha256: String(value) },
  ],
  checks: [
    { sheet: "Totals", cell: "B2", saved: "20", source_value: String(value) },
  ],
});
test("Memory compares checked pairs only, catches a renamed report by bytes and can be cleared", () => {
  const memory = releaseMemory(() => ({
    getItem: () => null,
    removeItem: () => {},
  }));
  const a = sample(3),
    b = sample(4);
  assert.equal(memory.prior(a).message, "");
  assert.equal(memory.prior(b).message, "");
  memory.remember(a);
  assert.match(memory.prior(a).message, /packaged files match/);
  b.files[0].name = "Renamed.xlsx";
  assert.match(
    memory.prior(b).message,
    /different source.*Totals!B2.*cannot cover/,
  );
  memory.clear();
  assert.equal(memory.prior(a).message, "");
  for (let i = 1; i <= 8; i++) memory.remember(sample(i));
  assert.equal(memory.size, 5);
  assert.doesNotMatch(memory.prior(a).message, /packaged files match/);
  assert.match(memory.prior(sample(7)).message, /packaged files match/);
});
test("Assessment distinguishes displayed changes from hidden link drift and tables", () => {
  const selection = sample(4),
    cell = { value: 20, linked: 2, display: "20" };
  const after = { value: 40, linked: 4, display: "40" };
  const result = {
    readiness: "REFRESH REQUIRED",
    bundle: {
      initial: { cells: [cell] },
      full_update_calculate_all: { cells: [after] },
    },
  };
  const assessment = () => assess({ selection, result });
  assert.match(assessment().reason, /Totals!B2.*20.*40.*\+20 \(\+100%\)/);
  after.display = "20";
  assert.match(assessment().reason, /same display/);
  Object.assign(after, cell);
  assert.equal(assessment().action, "Review before sending");
  result.readiness = "VERIFIED ON TESTED ENGINE";
  assert.equal(assessment().changes.length, 0);
  assert.match(assess({ selection: { table: true } }).reason, /table matches/);
});

test("Source priority uses changed links and affected cell counts, without comparing units", () => {
  const record = structuredClone(require("./budget.json"));
  const { checks } = record.selection;
  const { initial, full_update_calculate_all: final } = record.result.bundle;
  const add = (cell, source_cell, linked) => {
    checks.push({ ...checks[0], cell, source_cell });
    initial.cells.push({ ...initial.cells[0], linked });
    final.cells.push({ ...final.cells[0] });
  };
  add("C7", "D9", 75000);
  add("C8", "D9", 75000);
  add("C9", "D10", 82500);
  add("C10", "D10", 82500);
  add("C11", "D10", 82500);
  const result = assess(record);
  assert.deepEqual(
    result.changes.map((c) => c.index),
    [1, 2, 0, 3, 4, 5],
  );
  assert.deepEqual(
    result.groups.map((g) => g.linkedChange),
    [true, true, false],
  );
  assert.match(result.reason, /Operations!C7/);
  assert.equal(result.kind, "hold");
});
test("Selection and observed readiness choose different actions without granting export", () => {
  const { reviewAction, releaseAction } = require("./agent/assessment.js");
  const current = sample(4);
  for (const [args, kind] of [
    [{ unsupported: true, missing: "data.xlsx" }, "stop"],
    [{ missing: "data.xlsx" }, "request"],
    [{ current }, "review"],
    [{ previous: sample(3), current }, "recheck"],
    [{ previous: sample(4), current }, "reuse"],
  ])
    assert.equal(reviewAction(args).kind, kind);
  assert.equal(releaseAction("REFRESH REQUIRED", []).kind, "hold");
  assert.equal(releaseAction("VERIFIED ON TESTED ENGINE", ["C6"]).kind, "hold");
  assert.equal(releaseAction("VERIFIED ON TESTED ENGINE", []).kind, "package");
  assert.throws(() => releaseAction("unknown", []));
});
