const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createHash } = require("node:crypto");
const fs = require("node:fs");

test(
  "judge demo replays five synthetic observations without creating a job",
  { timeout: 45000 },
  async (t) => {
    const { chromium } = require("playwright");
    const server = spawn("python3", ["-m", "tests.pilot_local"], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(() => server.kill());
    const [line] = await once(server.stdout, "data");
    const origin = line.toString().trim();
    const browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH,
    });
    t.after(() => browser.close());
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
    const download = async (id) => {
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        page.click(id),
      ]);
      return fs.readFileSync(await file.path());
    };
    for (const [key, answer, actual] of [
      ["rate3", "30", "30"],
      ["rate4", "20", "40"],
      ["missing", "Blocked", "Blocked"],
      ["replay", null, "30"],
      ["fresh", "30", "30"],
    ]) {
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
        const bytes = await download("#archive");
        assert.equal(
          createHash("sha256").update(bytes).digest("hex"),
          summary.cases[key].zip,
        );
      } else assert.ok(await page.locator("#archive").isHidden());
      if (key !== "fresh") await page.click("#next");
    }
    assert.equal(await page.locator("#counter").innerText(), "5 of 5 explored");
    assert.ok(await page.locator("#next").isHidden());
    assert.deepEqual(JSON.parse(await download("#evidence a")), summary);
    await page.click("#reset");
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
