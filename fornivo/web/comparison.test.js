const { compare } = require("./comparison.js");
const test = require("node:test"),
  assert = require("node:assert/strict");
const release = (value) => ({
  files: [
    { name: "Budget.xlsx", pin: "a" },
    { name: "Costs.xlsx", pin: value },
  ],
  cells: [{ name: "Total!B7", refresh: value }],
  archive: value,
});
test("Cell comparisons align by sheet and address, flag changed inputs and leave zero or formatted values unambiguous", () => {
  const a = release("30"),
    b = release("40");
  const { files, rows } = compare(a, b);
  assert.deepEqual(
    files.map((f) => f.same),
    [true, false],
  );
  assert.deepEqual(rows, [
    ["Total!B7 · Refreshed", "30", "40", "+10 (+33.33%)"],
  ]);
  assert.equal(compare(release("0"), b).rows[0][3], "+40");
  assert.equal(
    compare(release("0.10"), release("0.30")).rows[0][3],
    "+0.20 (+200%)",
  );
  assert.equal(compare(release("1,200"), b).rows[0][3], "Changed");
  b.cells.unshift({ name: "A!A1", refresh: "2" });
  a.cells.push({ name: "B!A1", refresh: "5" });
  assert.deepEqual(
    compare(a, b).rows.map((r) => r[3]),
    ["+10 (+33.33%)", "Removed", "Added"],
  );
});
test("Table comparisons distinguish dimensions from content and reject mixed inputs", () => {
  const t = {
    table: { format: "CSV", rows: 20, columns: 3 },
    files: [{ name: "a.csv", pin: "1" }],
  };
  assert.throws(() => compare(release("1"), t), /two workbook/);
  assert.deepEqual(
    compare(t, { ...t, table: { ...t.table, rows: 10 } }).rows[1],
    ["Rows", 20, 10, "-10 (-50%)"],
  );
});
