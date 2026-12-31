const test = require("node:test"),
  assert = require("node:assert/strict");
const { releaseMemory } = require("./agent/memory.js");
const { compareInputs, journal } = require("./agent/journal.js");
const example = require("./budget.json");
test("Comparisons survive reload only with separate consent and never restore export rights", () => {
  const map = new Map();
  const store = () => ({
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  });
  const mem = releaseMemory(store);
  const prior = structuredClone(example);
  const s = prior.selection;
  const now = structuredClone(example);
  now.selection.files[1].sha256 = "e".repeat(64);
  now.selection.archive = "d".repeat(64);
  now.selection.checks[0].source_value = "91000";
  now.result.bundle.full_update_calculate_all.cells[0].display = "101000";

  mem.setEnabled(true);
  mem.remember(s, prior);
  assert.equal(releaseMemory(store).prior(s).baseline, undefined);
  mem.setDetailed(true);
  mem.remember(s, prior);
  const next = releaseMemory(store),
    advice = next.prior(now.selection);
  assert.equal(advice.kind, "recheck");
  assert.equal(advice.receipt, undefined);
  assert.equal(next.prior(s).receipt, undefined);
  assert.match(
    compareInputs(now.selection, advice.baseline, now)[0].detail,
    /82500 to 91000.*92500.*101000/,
  );
  assert.doesNotMatch(
    [...map.values()].join(""),
    /Staffing|formula|ticket|Department/,
  );
  map.set("fornivo.observations.v1", "[{}]");
  assert.equal(next.prior(s).baseline, undefined);
  assert.match(next.problem, /unavailable/);
  next.setDetailed(false);
  assert.equal(next.detailed, false);
  next.clear();
  assert.equal(map.size, 0);
});

test("Stored observations drop unrelated data and do not cross source pins", () => {
  const map = new Map();
  const log = journal({
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  });
  log.set(true);
  log.recordCheck(
    { ...example, question: "Private text", ticket: "not for storage" },
    [example.selection],
  );
  assert.equal(log.lookup(example.selection).status, "REFRESH REQUIRED");
  const wrong = structuredClone(example.selection);
  wrong.files[1].sha256 = "1".repeat(64);
  assert.equal(log.lookup(wrong), undefined);
  assert.doesNotMatch(
    [...map.values()].join(""),
    /Private text|not for storage/,
  );
  log.set(false);
  assert.equal(map.size, 0);
});
