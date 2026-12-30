// Real local requests, browser callback and file checks. Mocked Box and Fly.
const test = require("node:test");
const assert = require("node:assert/strict");
const { launchPilot, downloadBytes } = require("./tests/pilot-browser.js");

test(
  "Mocked OAuth popup, folder confirmation and ZIP export use one verification",
  { timeout: 35000 },
  async (t) => {
    const { browser, origin } = await launchPilot(t, true);
    const page = await browser.newPage({
      viewport: { width: 365, height: 780 },
    });
    const calls = [];
    page.on("request", (r) => {
      if (r.method() === "POST") calls.push(new URL(r.url()).pathname);
    });
    await page.context().route("https://account.box.com/**", async (route) => {
      const state = new URL(route.request().url()).searchParams.get("state");
      const location =
        origin + "/box/callback?state=" + state + "&code=synthetic";
      await route.fulfill({ status: 302, headers: { location }, body: "" });
    });
    await page.goto(origin + "/workspace");
    await page.setInputFiles("#picker", {
      name: "data.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("a,b"),
    });
    await page.check("#approve");
    await page.click("#verify");
    await page.waitForSelector("#to-box");
    await page.check("#approve");
    await page.click("#to-box");
    await page.click("[data-login]");
    await page
      .getByText("My reports", { exact: true })
      .click({ timeout: 8000 });
    await page.getByText(/New private folder in My reports/).waitFor();
    assert.equal(calls.includes("/api/box/save"), false);
    assert.equal(
      await page
        .locator(".save-box")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    await page.click("[data-confirm]");
    const link = page.getByRole("link", { name: "Open in Box" });
    await link.waitFor();
    assert.equal(
      await link.getAttribute("href"),
      "https://app.box.com/folder/77",
    );
    await page.click("[data-exit]");
    assert.ok((await downloadBytes(page, "#download")).length > 0);
    assert.deepEqual(calls, [
      "/api/review",
      "/api/verify",
      "/api/box/begin",
      "/api/box/connect",
      "/api/box/folders",
      "/api/download",
      "/api/box/save",
      "/api/download",
    ]);
  },
);
