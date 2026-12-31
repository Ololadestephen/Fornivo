const test = require("node:test");
const assert = require("node:assert/strict");
const { launchPilot } = require("./tests/pilot-browser.js");

test(
  "Real local Calc with mock Fly and NEAR shares only categories and never sends the recovery draft",
  { skip: process.env.FORNIVO_CALC_TEST !== "1", timeout: 65000 },
  async (t) => {
    const { browser, origin } = await launchPilot(t, false, true);
    const page = await browser.newPage({
      viewport: { width: 360, height: 800 },
    });
    const calls = [],
      frames = [];
    page.on("request", (r) => {
      if (r.method() !== "POST") return;
      const path = new URL(r.url()).pathname;
      calls.push(path);
      if (path === "/api/investigate") frames.push(JSON.parse(r.postData()));
    });
    await page.goto(origin + "/workspace");
    await page.click("#sample");
    await page.check("#approve");
    await page.click("#verify");
    await page.click("#inquiry summary");
    await page.fill("#ceiling", "30");
    await page.fill("#objective", "Is the client limit still enough?");
    assert.match(await page.innerText("#constraint"), /by 10.*Hold/);
    assert.deepEqual(frames, []);
    await page.click("#investigate-ai");
    await page.waitForSelector("#recovery-text");
    assert.deepEqual(
      frames,
      [[], ["ceiling:over"]].map((observations) => ({
        goal: "Is the client limit still enough?",
        limit: true,
        history: false,
        observations,
      })),
    );
    assert.match(await page.inputValue("#recovery-text"), /40.*30/);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      360,
    );
    assert.deepEqual(calls, [
      "/api/review",
      "/api/verify",
      "/api/investigate",
      "/api/investigate",
    ]);
    for (const selector of [
      "#ask-ai",
      "#investigate-ai",
      "#to-box",
      "#download",
    ])
      assert.ok(await page.isDisabled(selector));
    assert.ok(!(await page.isChecked("#approve")));
  },
);

test(
  "Invalid recovery stops once and preserves the local warning and export consent",
  { skip: process.env.FORNIVO_CALC_TEST !== "1", timeout: 65000 },
  async (t) => {
    const { browser, origin } = await launchPilot(t, false, true);
    const page = await browser.newPage();
    const model = ["missing", "impact", "export"];
    let dispatches = 0;
    await page.route("**/api/investigate", (route) =>
      route.fulfill({ json: { action: model[dispatches++] } }),
    );
    await page.goto(origin + "/workspace");
    await page.click("#sample");
    await page.check("#approve");
    await page.click("#verify");
    await page.click("#inquiry summary");
    await page.fill("#ceiling", "30");
    await page.fill("#objective", "What if my recipient cannot refresh?");
    await page.click("#investigate-ai");
    await page.getByText(/AI investigation stopped/).waitFor();
    assert.equal(dispatches, 3);
    assert.match(await page.innerText("#constraint"), /Hold/);
    assert.equal(await page.locator("#recovery-text").count(), 0);
    assert.ok(await page.isDisabled("#investigate-ai"));
    assert.ok(await page.isDisabled("#download"));
    assert.ok(await page.isEnabled("#ceiling"));
    await page.click("#ask summary");
    await page.click('[data-topic="recipient"]');
    assert.match(await page.innerText("#reply"), /Local answer/);
  },
);

test("Investigation transport sends a same-origin consented POST and never follows redirects", async () => {
  const { requestAction } = await import("./agent/follow-up.js");
  const frame = {
    goal: "What changed?",
    limit: true,
    history: true,
    observations: ["versions:up"],
  };
  const mockInvestigationPost = async (path, options) => {
    assert.equal(path, "/api/investigate");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.equal(options.headers["X-Approve"], "investigate-near");
    assert.deepEqual(JSON.parse(options.body), frame);
    return { ok: true, json: () => ({ action: "source" }) };
  };
  assert.deepEqual(await requestAction("mock", frame, mockInvestigationPost), {
    action: "source",
  });
  await assert.rejects(
    requestAction("mock", frame, async () => ({ ok: false })),
  );
});
