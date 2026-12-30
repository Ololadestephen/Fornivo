const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { launchPilot, downloadBytes } = require("./tests/pilot-browser.js");

test(
  "judge demo replays five synthetic observations without creating a job",
  { timeout: 45000 },
  async (t) => {
    const { browser, origin } = await launchPilot(t);
    const page = await browser.newPage({
      viewport: { width: 1440, height: 950 },
    });
    const errors = [],
      unexpected = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.route("**/*", (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (
        request.method() !== "GET" ||
        url.origin !== origin ||
        url.pathname.startsWith("/api/")
      ) {
        unexpected.push(url.pathname);
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(origin + "/demo");
    await page.waitForSelector("#quiz");
    const summary = await (
      await page.request.get(origin + "/demo.json")
    ).json();
    await page.click("#method summary");
    assert.ok(
      (await page.locator("#proof").innerText()).includes(
        summary.cases.rate4.zip,
      ),
    );
    assert.match(await page.locator("#proof").innerText(), /3 files matched/);
    assert.deepEqual(
      JSON.parse(await downloadBytes(page, "#method a")),
      summary,
    );
    await page.click("#method summary");
    for (const [key, answer, actual] of [
      ["rate3", "30", "30"],
      ["rate4", "20", "40"],
      ["missing", "Blocked", "Blocked"],
      ["replay", null, "30"],
      ["fresh", "30", "30"],
    ]) {
      assert.ok(await page.locator("#recap").isHidden());
      assert.equal(await page.locator("#pick").inputValue(), key);
      assert.equal(await page.locator("#refreshed").innerText(), "?");
      if (answer)
        await page
          .locator(".choices")
          .getByText(answer, { exact: true })
          .click();
      else await page.click("#reveal");
      assert.equal(await page.locator("#refreshed").innerText(), actual);
      if (key === "rate4")
        assert.match(
          await page.locator("#answer").innerText(),
          /prediction was 20/,
        );
      await page.click("#evidence summary");
      if (summary.cases[key].zip) {
        const bytes = await downloadBytes(page, "#archive");
        assert.equal(
          createHash("sha256").update(bytes).digest("hex"),
          summary.cases[key].zip,
        );
      } else assert.ok(await page.locator("#archive").isHidden());
      if (key !== "fresh") await page.click("#next");
    }
    assert.equal(await page.locator("#counter").innerText(), "5 of 5 explored");
    assert.ok(await page.locator("#next").isHidden());
    assert.deepEqual(
      JSON.parse(await downloadBytes(page, "#evidence a")),
      summary,
    );
    await page.click("#finish");
    assert.equal(await page.locator(":focus").getAttribute("id"), "takeaway");
    assert.ok(await page.locator("#recap").isVisible());
    assert.deepEqual(await page.locator("#findings dd").allTextContents(), [
      "30",
      "40",
      "Blocked",
      "30",
      "30",
    ]);
    assert.equal(
      await page.locator("#recap .primary").getAttribute("href"),
      "/workspace",
    );
    await page.click("#reset");
    assert.ok(await page.locator("#recap").isHidden());
    assert.equal(await page.locator("#counter").innerText(), "0 of 5 explored");
    await page.locator("#cases button").nth(1).click();
    await page.click("#reveal");
    await page.click("#evidence summary");
    let downloaded = false;
    page.on("download", () => {
      downloaded = true;
    });
    await page.route("**/example.zip", (r) =>
      r.fulfill({ body: "wrong archive" }),
    );
    await page.click("#archive");
    await page.getByText(/Download stopped/).waitFor();
    assert.equal(downloaded, false);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.selectOption("#pick", "missing");
    await page.click("#reveal");
    assert.equal(await page.locator("#refreshed").innerText(), "Blocked");
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      390,
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
  },
);
