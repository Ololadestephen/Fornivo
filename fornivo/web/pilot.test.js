const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const { createHash } = require("node:crypto");

async function download(page, id) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.click("#" + id),
  ]);
  return fs.readFileSync(await file.path());
}

test(
  "public journey with mocked Fly transport and real table and optional local Calc checks",
  { timeout: 90000 },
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
      viewport: { width: 375, height: 790 },
    });
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    const dispatched = [];
    page.on("request", (req) => {
      if (req.method() === "POST") dispatched.push(new URL(req.url()).pathname);
    });
    await page.goto(origin);
    const home = page.locator(".hero");
    assert.equal(
      await page
        .locator("a.btn svg, .guide a svg, footer a svg, .verdict svg")
        .count(),
      0,
    );
    assert.doesNotMatch(
      await page.locator("body").textContent(),
      /[\u2014\u2190-\u21ff]/u,
    );
    assert.equal(await page.locator("#picker").count(), 0);
    await page.locator("fieldset label").last().click();
    assert.equal(await page.locator(".cell strong:visible").innerText(), "40");
    await page.keyboard.press("ArrowLeft");
    assert.equal(await page.locator(".cell strong:visible").innerText(), "20");
    assert.deepEqual(dispatched, []);
    await home.getByText("Verify your files").click();
    assert.equal(page.url(), origin + "/workspace");
    assert.equal(await page.locator("#choose svg, #steps i").count(), 0);
    await page.locator(".brand").click();
    await home.getByText("Judge demo").click();
    assert.equal(page.url(), origin + "/demo");
    await page.waitForSelector("#quiz");
    assert.deepEqual(dispatched, []);
    await page.getByText("Review the sample").click();
    await page.waitForSelector("#verify");
    assert.equal(await page.locator("#restart svg").count(), 0);
    assert.equal(page.url(), origin + "/workspace");
    assert.equal(await page.locator("h1").innerText(), "Review the sample");
    assert.ok(await page.isDisabled("#verify"));
    assert.deepEqual(dispatched, ["/api/review"]);
    await page.reload();
    await page.waitForSelector("#picker", { state: "attached" });
    const pick = async (text) =>
      page.setInputFiles("#picker", {
        name: "sales.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(text),
      });
    await pick("a,b\n1,=2");
    await page.locator("#error").filter({ hasText: "Formula-like" }).waitFor();
    for (const excel of process.env.FORNIVO_CALC_TEST === "1"
      ? [false, true]
      : [false]) {
      if (excel) {
        await page.click("#example");
        await page.waitForSelector("#quiz");
        await page.getByText("Review the sample").click();
      } else await pick("a,b\n1,2");
      await page.waitForSelector("#verify");
      assert.ok(await page.isDisabled("#verify"));
      await page.check("#approve");
      await page.click("#verify");
      await page.waitForSelector("#download");
      assert.equal(await page.locator("#download svg").count(), 0);
      assert.ok(await page.isDisabled("#download"));
      assert.equal(
        await page.locator("h1").innerText(),
        excel ? "Refresh required" : "Table structure verified",
      );
      const receipt = JSON.parse(await download(page, "receipt"));
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      await page.check("#approve");
      const archive = await download(page, "download");
      assert.equal(
        createHash("sha256").update(archive).digest("hex"),
        receipt.selection.archive,
      );
      await page.click("#restart");
    }
    assert.deepEqual(errors, []);
  },
);
