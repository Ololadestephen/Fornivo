const test = require("node:test"),
  assert = require("node:assert/strict");
const { launchPilot, downloadBytes } = require("./tests/pilot-browser.js");
const { releaseMemory } = require("./agent/memory.js");
const example = require("./budget.json");
test("Device history saves five fingerprints with dates, validates storage and cannot approve anything", () => {
  let stored = null;
  const store = {
    getItem: () => stored,
    setItem: (_, text) => (stored = text),
    removeItem: () => (stored = null),
  };
  const memory = releaseMemory(() => store);
  const selection = example.selection;
  memory.remember(selection, example);
  assert.equal(stored, null);
  memory.setEnabled(true);
  for (let i = 0; i < 7; i++) {
    const s = structuredClone(selection);
    s.archive = String(i).repeat(64);
    s.files[1].sha256 = String(i + 1).repeat(64);
    memory.remember(s, example);
  }
  assert.equal(JSON.parse(stored).length, 5);
  assert.doesNotMatch(
    stored,
    /Department|Staffing|85000|Operations|REFRESH|profile|receipt/,
  );
  const next = releaseMemory(() => store);
  assert.match(
    next.prior(selection).message,
    /Device history.*different source.*cannot cover/,
  );
  assert.equal(next.prior(selection).receipt, undefined);
  const forged = JSON.parse(stored)[0];
  forged.archive = selection.archive;
  stored = JSON.stringify([forged]);
  assert.equal(next.prior(selection).kind, "recheck");
  assert.match(next.prior(selection).message, /different source.*cannot cover/);
  stored = '[{"receipt":"fake"}]';
  assert.equal(next.prior(selection).message, "");
  assert.match(next.problem, /unavailable/);
  next.clear();
  assert.equal(stored, null);
  store.getItem = () => {
    throw new Error("disabled");
  };
  assert.equal(next.enabled, false);
  assert.doesNotThrow(() => next.remember(selection, example));
});

test("Same-tab receipt is available without a rerun. Reload preserves only the optional fingerprint", async (t) => {
  const { browser, origin } = await launchPilot(t);
  const page = await browser.newPage({ viewport: { width: 340, height: 800 } });
  const calls = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/verify")) calls.push(r.url());
  });
  await page.goto(origin + "/workspace");
  const pick = async () =>
    page.setInputFiles("#picker", {
      name: "private.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("A,B\n1,2"),
    });
  assert.ok(!(await page.isChecked("#keep")));
  await page.check("#keep");
  await pick();
  await page.check("#approve");
  await page.click("#verify");
  const first = await downloadBytes(page, "#receipt");
  assert.match(await page.innerText(".activity"), /No matching prior check/);
  await page.click("#restart");
  await pick();
  assert.deepEqual(await downloadBytes(page, "#prior-receipt"), first);
  assert.ok(await page.isDisabled("#verify"));
  await page.reload();
  await pick();
  await page.waitForSelector("#prior");
  assert.match(
    await page.innerText("#prior"),
    /Device history.*fingerprints match/,
  );
  assert.equal(await page.locator("#prior-receipt").count(), 0);
  assert.ok(await page.isDisabled("#verify"));
  assert.equal(await page.getAttribute("#prior a", "href"), "/releases");
  await page.click("#restart");
  await page.click("#forget");
  assert.ok(!(await page.isChecked("#keep")));
  await page.reload();
  await pick();
  await page.waitForSelector("#verify");
  assert.equal(await page.locator("#prior").count(), 0);
  assert.equal(calls.length, 1);
});
