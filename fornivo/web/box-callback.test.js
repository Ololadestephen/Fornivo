const test = require("node:test");
const assert = require("node:assert/strict");
const { launchPilot } = require("./tests/pilot-browser.js");

test("Callback strips URL parameters and rejects repeated sign-in parameters", async (t) => {
  const { browser, origin } = await launchPilot(t);
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(origin + "/workspace");
  await page.evaluate(async () => {
    const { authChannel } = await import("/box-callback.js");
    const channel = authChannel("x".repeat(43));
    window.reply = new Promise((resolve) => {
      channel.onmessage = (event) => resolve(event.data);
    });
  });
  const duplicate = await page.context().newPage();
  const base = origin + "/box/callback?state=" + "x".repeat(43);
  await duplicate.goto(base + "&state=malformed&code=test");
  assert.equal(duplicate.url(), origin + "/box/callback");
  const response = await page.context().newPage();
  await response.goto(base + "&code=test&code=changed", {
    waitUntil: "commit",
  });
  const message = await page.evaluate(() => window.reply);
  assert.equal(message.code, null);
});
