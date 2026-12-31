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
  await page.goto(origin);
  await page.locator("details:has(a[href='/demo#budget']) summary").click();
  await page.click('a[href="/demo#budget"]');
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
  const changed = structuredClone(budget);
  changed.selection.files[1].sha256 = "0".repeat(64);
  await page.route("**/budget.json", (r) => r.fulfill({ json: changed }), {
    times: 1,
  });
  await page.reload();
  await page.getByText(/Couldn’t confirm the budget evidence/).waitFor();
  assert.ok(await page.isHidden("#budget-body"));
  await page.route("**/demo/budget.zip", (r) => r.fulfill({ body: "altered" }));
  await page.reload();
  await page.getByText(/Couldn’t confirm the budget evidence/).waitFor();
  assert.ok(await page.isHidden("#budget-body"));
  assert.deepEqual(requests, []);
});

test(
  "A budget ZIP from the demo verifies in the real workspace with local Calc and mocked Fly and NEAR",
  { skip: process.env.FORNIVO_CALC_TEST !== "1" },
  async (t) => {
    const { browser, origin } = await launchPilot(t, false, true);
    const page = await browser.newPage({
      viewport: { width: 360, height: 820 },
    });
    await page.goto(origin + "/demo#budget");
    await page.click("#budget summary");
    const buffer = await downloadBytes(page, "#budget-download");
    await page.goto(origin + "/workspace");
    await page.setInputFiles("#picker", {
      name: "Budget.zip",
      mimeType: "application/zip",
      buffer,
    });
    await page.check("#approve");
    await page.click("#verify");
    await page.click("#ask summary");
    const ask = async (question) => {
      await page.fill("#query", question);
      await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/ask")),
        page.click("#ask-ai"),
      ]);
    };
    await ask("Where should I look?");
    await page.getByText(/AI-selected explanation.*Payroll!D8/).waitFor();
    assert.match(
      await page.innerText("#reply"),
      /Planning\/Staffing.xlsx.*82500.*Operations!C6/,
    );
    await ask("What should I check and tell my client?");
    await page.waitForSelector("#note-body");
    assert.match(
      await page.innerText("#reply"),
      /AI-selected explanation.*Payroll!D8.*wrong figure/,
    );
    assert.doesNotMatch(
      await page.inputValue("#note-body"),
      /Confirm Payroll|wrong figure/,
    );
    assert.match(
      await page.inputValue("#note-body"),
      /Refresh trusted links.*Operations!C6.*85000.*92500/,
    );
    assert.ok(await page.isDisabled("#download"));
    assert.ok(await page.isDisabled("#ask-ai"));
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      360,
    );
  },
);
