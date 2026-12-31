const test = require("node:test"),
  assert = require("node:assert/strict");
const { launchPilot } = require("./tests/pilot-browser.js");
test("Recorded recovery checks both ZIPs, pauses on ambiguity and never guesses a rate", async (t) => {
  const { browser, origin } = await launchPilot(t);
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  const unexpected = [];
  await page.route("**/*", (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (
      url.origin !== origin ||
      req.method() !== "GET" ||
      url.pathname.startsWith("/api/")
    ) {
      unexpected.push(url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(origin + "/demo");
  await page.click('#brief a[href="#lost"]');
  await page.click("#recover-demo");
  await page.waitForSelector(".source-choice");
  assert.equal(await page.locator(".source-choice").count(), 2);
  assert.ok(await page.isHidden("#selection-result"));
  assert.equal(
    await page.locator(".source-choice[aria-pressed=true]").count(),
    0,
  );
  for (const [i, total] of ["$30,000", "$40,000"].entries()) {
    await page.locator(".source-choice").nth(i).click();
    assert.ok((await page.innerText("#selection-result")).includes(total));
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      360,
    );
  }
  await page.click('#lost a[href="#matched"]');
  await page.click("#matched .sample-note summary");
  assert.match(await page.innerText("#matching-note"), /\$30,000/);
  await page.click('#matched a[href="#investigation"]');
  await page.click("#investigate");
  await page.click("#jump-to-plans");
  assert.equal(
    await page.evaluate(() => document.activeElement.id),
    "comparison-title",
  );
  await page.selectOption("#concern", { index: 1 });
  await page.click("#next-move");
  assert.match(await page.innerText("#prepared-message"), /Extract both/);
  await page.click("#standard-mode");
  assert.match(await page.innerText("#standard-trace"), /earlier ZIP/);
  await page.click("#verdict .sample-note summary");
  assert.match(await page.innerText("#quote-note"), /\$40,000/);
  await page.route("**/example.zip", (route) =>
    route.fulfill({ body: "changed" }),
  );
  await page.goto(origin + "/demo#lost");
  await page.reload();
  await page.click("#recover-demo");
  await page.getByText(/Could not verify both/).waitFor();
  assert.equal(await page.locator(".source-choice").count(), 0);
  assert.deepEqual(unexpected, []);
});

const { matchingDecision, quoteSteps } = require("./agent/cases.js");
const { investigate } = require("./agent/investigation.js");
const data = require("./demo.json");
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
  assert.deepEqual(
    steps.filter((s) => s.selected).map((s) => s.tool),
    data.recorded_plan.tools,
  );
  assert.deepEqual(
    steps.filter((s) => !s.selected).map((s) => s.trigger),
    ["drift", "risk"],
  );
  for (const plan of [
    undefined,
    { ...data.recorded_plan, category: "table" },
    { ...data.recorded_plan, tools: ["approve"] },
  ]) {
    const local = quoteSteps({ ...data, recorded_plan: plan }, i);
    assert.ok(local.every((s) => !s.selected));
    assert.deepEqual(
      local.map((s) => s.tool),
      steps.map((s) => s.tool),
    );
  }
  assert.match(steps.at(-1).detail, /\$40,000/);
  const altered = structuredClone(data);
  altered.cases.missing.files["Report.xlsx"] = "0".repeat(64);
  assert.throws(() => quoteSteps(altered, i));
});
