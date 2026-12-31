const { launchPilot } = require("./tests/pilot-browser.js");
const { explain } = require("./agent/ask.js");
const test = require("node:test"),
  assert = require("node:assert/strict");
test("Only known topics produce local text", () => {
  const answers = { recipient: "Local" };
  for (const topics of [
    ["PASS"],
    ["<script>"],
    ["constructor"],
    {},
    [],
    ["recipient", "new"],
  ])
    assert.equal(explain(topics, answers), "");
  assert.equal(explain(["recipient"], answers), "Local");
});
test("Mocked NEAR sees only opt-in questions. Export stays locked through a failure", async (t) => {
  const { browser, origin } = await launchPilot(t, false, true);
  const page = await browser.newPage({ viewport: { width: 360, height: 820 } });
  const questions = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/ask")) questions.push(r.postData());
  });
  await page.goto(origin + "/workspace");
  await page.setInputFiles("#picker", {
    name: "private.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Private,Values\n1,2"),
  });
  await page.check("#approve");
  await page.click("#verify");
  await page.click("#ask summary");
  await page.click("[data-topic=draft]");
  assert.match(
    await page.inputValue("#note-body"),
    /CSV.*2 rows and 2 columns/,
  );
  await page.fill("#note-body", "Edited locally");
  await page.click("[data-topic=next]");
  await page
    .getByRole("button", { name: "Plan my review and draft a note" })
    .click();
  assert.match(
    await page.innerText("#reply"),
    /Compare 2 rows.*packaged table/,
  );
  assert.equal(await page.inputValue("#note-body"), "Edited locally");
  await page.click("[data-topic=draft]");
  assert.equal(await page.inputValue("#note-body"), "Edited locally");
  await page.click("[data-topic=recipient]");
  assert.match(await page.innerText("#reply"), /Local answer/);
  assert.deepEqual(questions, []);
  await page.fill("#query", "How should I send it?");
  await page.click("#ask-ai");
  await page.getByText(/AI-selected explanation/).waitFor();
  assert.deepEqual(questions, ["How should I send it?"]);
  assert.match(await page.innerText("#reply"), /packaged table.*Send the ZIP/);
  assert.ok(await page.isDisabled("#download"));
  await page.route("**/api/ask", (r) =>
    r.fulfill({ json: { topics: ["approve", "<script>"], remaining: 0 } }),
  );
  await page.click("#ask-ai");
  await page.getByText(/AI unavailable/).waitFor();
  assert.equal(await page.locator("#reply script").count(), 0);
  assert.ok(await page.isDisabled("#download"));
  assert.ok(await page.isDisabled("#ask-ai"));
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    360,
  );
});
test("An AI plan can select specific advice without inventing figures, sending or approving", () => {
  const { assess } = require("./agent/assessment.js");
  const { explanations } = require("./agent/ask.js");
  const record = require("./budget.json");
  const answers = explanations(record, assess(record), "");
  assert.match(
    explain(["next"], answers),
    /Payroll!D8.*Staffing.xlsx.*82500.*Operations!C6/,
  );
  assert.match(
    explain(["impact"], answers),
    /85000.*92500.*7500.*wrong figure/,
  );
  assert.match(
    explain(["draft"], answers),
    /Department.xlsx.*Refresh trusted links.*Operations!C6.*92500/,
  );
  const plan = explain(["next", "impact", "draft"], answers);
  assert.match(plan, /Payroll!D8.*wrong figure/);
  assert.doesNotMatch(plan, /Please extract/);
  assert.equal(explain(["privacy", "draft"], answers), "");
  assert.equal(explain(["draft", "impact"], answers), "");
  assert.equal(explain(["scope", "next"], answers), "");
});
