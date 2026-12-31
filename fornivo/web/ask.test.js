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
