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
