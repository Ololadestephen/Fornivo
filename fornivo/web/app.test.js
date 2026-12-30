// Runs against existing historical receipts with disposable copies of the snapshot and approvals.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const fs = require("node:fs");
const { createHash } = require("node:crypto");

const config = process.env.FORNIVO_TEST_CONFIG || ".evidence/m3/workspace.json";
const sha = (data) => createHash("sha256").update(data).digest("hex");

test(
  "private release review, history, controls and export",
  { skip: !fs.existsSync(config), timeout: 45000 },
  async (t) => {
    const { chromium } = require("playwright");
    const temp = fs.mkdtempSync(join(tmpdir(), "fornivo-test-"));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const cfg = JSON.parse(fs.readFileSync(config));
    const snapshot = join(temp, "snapshot");
    fs.cpSync(cfg.snapshot, snapshot, { recursive: true });
    const settings = join(temp, "config.json");
    fs.writeFileSync(settings, JSON.stringify({ ...cfg, snapshot }));
    const server = spawn(
      "python3",
      ["-m", "fornivo.workspace", "--config", settings, "--port", "0"],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    t.after(() => server.kill());
    const [line] = await once(server.stdout, "data");
    const base = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0] + "/";
    const browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROME_PATH,
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) =>
      route.request().url().startsWith(base) ? route.continue() : route.abort(),
    );
    await page.goto(base);
    const act = (action) =>
      page
        .locator('[data-action="' + action + '"]:visible')
        .first()
        .click();
    const close = () => page.keyboard.press("Escape");
    const wait = (q) => page.waitForSelector(q);
    await wait(".hero");
    assert.deepEqual(await page.locator(".values strong").allInnerTexts(), [
      "20",
      "20",
      "40",
    ]);
    await act("file-source");
    assert.match(await page.locator("dialog").innerText(), /Source value/);
    await close();
    await act("receipt");
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      act("download"),
    ]);
    const receipt = JSON.parse(fs.readFileSync(await file.path()));
    assert.equal(receipt.release.recalculated, "40");
    assert.equal(receipt.checks.length, 5);
    assert.ok(!JSON.stringify(receipt).includes("worker_id"));
    await close();
    await page.click("#history");
    await wait(".releases");
    await page.click('button.releases[data-key="1"]');
    await wait(".alert");
    assert.equal(await page.locator('[data-action="review"]').count(), 0);
    assert.deepEqual(await page.locator(".values strong").allInnerTexts(), [
      "20",
      "20",
      "30",
    ]);
    await act("latest");
    await wait("[data-action=review]");
    for (const width of [320, 360, 390, 540, 720, 768, 960, 1280]) {
      await page.setViewportSize({ width, height: 860 });
      for (const tab of ["files", "checks"]) {
        await page.click('[data-key="' + tab + '"]');
        const overflow = await page.evaluate(() =>
          Array.from(
            document.querySelectorAll(
              "html,.row,.tabs,.section-head,.hero,.values,.top",
            ),
          ).some((el) => el.scrollWidth > el.clientWidth + 2),
        );
        assert.ok(!overflow, width + " " + tab + " overflow");
      }
    }
    await page.click("[data-key=missing]");
    assert.match(await page.locator("dialog").innerText(), /Blocked/);
    await close();
    await act("review");
    const submit = page.locator("[data-action=export]");
    assert.ok(await submit.isDisabled());
    await page.check("#whole");
    assert.ok(await submit.isDisabled());
    await page.check("#ack");
    const [archive] = await Promise.all([
      page.waitForEvent("download"),
      act("export"),
    ]);
    assert.equal(
      sha(fs.readFileSync(await archive.path())),
      receipt.release.archive,
    );
    await wait("[data-action=instructions]");
    await close();
    await act("review");
    await page.check("#whole");
    await page.check("#ack");
    const source = join(snapshot, "Inputs", "Rates.xlsx");
    fs.renameSync(source, source + ".missing");
    await act("export");
    await wait("#export-message:not(:empty)");
    await page.waitForFunction(() =>
      document.querySelector("#export-message").innerText.includes("no longer"),
    );
    await close();
    await act("recheck");
    await wait(".alert");
    assert.equal(await page.locator('[data-action="review"]').count(), 0);
    assert.equal(
      fs.readdirSync(join(temp, "exports")).filter((n) => n.endsWith(".zip"))
        .length,
      1,
    );
    assert.deepEqual(errors, []);
  },
);
