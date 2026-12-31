const { launchPilot, downloadBytes } = require("./tests/pilot-browser.js");
const { budgetFinding } = require("./agent/budget.js");
const { createHash } = require("node:crypto");
const test = require("node:test"),
  assert = require("node:assert/strict");
const budget = require("./budget.json");
test("Budget decisions use the same missing-source and hold rules as uploads", () => {
  assert.equal(budgetFinding(budget, false).kind, "request");
  assert.equal(budgetFinding(budget, true).kind, "hold");
  const changed = structuredClone(budget);
  changed.result.bundle.full_update_calculate_all.cells[0].value = 1;
  assert.throws(() => budgetFinding(changed, true));
});

test("The recorded budget loads on demand and refuses a substituted ZIP without any jobs", async (t) => {
  const { browser, origin } = await launchPilot(t);
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  const requests = [];
  await page.route("**/*", (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (
      req.method() !== "GET" ||
      url.origin !== origin ||
      url.pathname.startsWith("/api/")
    ) {
      requests.push(url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(origin + "/demo");
  await page.click('nav a[href="#budget"]');
  await page.waitForSelector("#budget-action");
  assert.match(await page.innerText("#budget-action"), /Add the linked source/);
  assert.equal(await page.innerText("#budget-after"), "Blocked");
  await page.getByRole("button", { name: "Both workbooks" }).click();
  assert.equal(await page.innerText("#budget-after"), "$92,500");
  assert.match(await page.innerText("#budget-note"), /\$7,500/);
  await page.click("#budget summary");
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    320,
  );
  assert.equal(
    createHash("sha256")
      .update(await downloadBytes(page, "#budget-download"))
      .digest("hex"),
    budget.selection.archive,
  );
  await page.route("**/demo/budget.zip", (r) => r.fulfill({ body: "altered" }));
  await page.reload();
  await page.getByText(/Couldn’t confirm the budget evidence/).waitFor();
  assert.ok(await page.isHidden("#budget-body"));
  assert.deepEqual(requests, []);
});
