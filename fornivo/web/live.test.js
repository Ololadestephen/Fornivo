// Mock transport only. Browser sign-in, callbacks, local ledger and ZIP export are real.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const { createHash } = require("node:crypto");

test(
  "mock Box and Fly, local picker, review, export and history",
  { timeout: 30000 },
  async (t) => {
    const { chromium } = require("playwright");
    const server = spawn("python3", ["-m", "tests.browser_mock"], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(() => server.kill());
    const [line] = await once(server.stdout, "data");
    const base = line.toString().trim();
    const b = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROME_PATH,
    });
    t.after(() => b.close());
    const page = await b.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(6000);
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === base) return route.continue();
      if (url.origin === "https://account.box.com") {
        const state = url.searchParams.get("state");
        assert.equal(url.searchParams.get("scope"), "root_readonly");
        return route.fulfill({
          status: 302,
          headers: {
            location: base + "/box/callback?code=mock&state=" + state,
          },
        });
      }
      return route.abort();
    });
    await page.goto(base);
    const escaped = await page.evaluate(async () => {
      const { esc } = await import("./shared.js");
      const { setup } = await import("./views.js");
      const payload = "<img src=x onerror=alert(1)>";
      const box = document.createElement("div");
      box.innerHTML = setup({ callback: payload });
      return [
        box.querySelector("code").textContent,
        !!box.querySelector("img"),
        esc("a&b"),
      ];
    });
    assert.deepEqual(escaped, [
      "<img src=x onerror=alert(1)>",
      false,
      "a&amp;b",
    ]);
    const click = (op) =>
      page
        .locator("[data-op=" + op + "]")
        .first()
        .click();
    await click("login");
    await page.fill("#client", "testapp");
    await page.fill("#secret", "testsecret");
    await click("connect");
    await page.getByText("May", { exact: true }).click();
    await page.getByText("Forecast.xlsx", { exact: true }).click();
    await page.waitForSelector("[data-op=verify]");
    async function consent() {
      assert.ok(await page.isDisabled("#confirm"));
      await page.check("#whole");
      assert.ok(await page.isDisabled("#confirm"));
      await page.check("#terms");
    }
    await consent();
    await click("verify");
    await page.waitForSelector("[data-op=download]");
    assert.deepEqual(await page.locator(".values strong").allInnerTexts(), [
      "20",
      "20",
      "30",
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    const download = async (op) => {
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        click(op),
      ]);
      return fs.readFileSync(await file.path());
    };
    const receipt = JSON.parse(await download("receipt"));
    await consent();
    const data = await download("download");
    assert.equal(
      createHash("sha256").update(data).digest("hex"),
      receipt.manifest.archive_sha256,
    );
    await page.click("#history");
    await click("open");
    await page.waitForSelector("[data-op=download]");
    await page.click("#work");
    await click("disconnect");
    await page.waitForSelector("[data-op=login]");
    assert.deepEqual(errors, []);
  },
);
