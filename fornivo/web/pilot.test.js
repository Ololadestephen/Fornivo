const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { launchPilot, downloadBytes } = require("./tests/pilot-browser.js");

test(
  "public journey with mocked Fly transport and real table and optional local Calc checks",
  { timeout: 90000 },
  async (t) => {
    const { browser, origin } = await launchPilot(t);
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
    await page.click(".findings summary");
    assert.match(
      await page.locator(".findings").innerText(),
      /Sheet1!A1.*Saved value 20/,
    );
    assert.match(
      await page.locator("#stage").innerText(),
      /Report.xlsx depends on Inputs\/Rates.xlsx/,
    );
    await page.reload();
    await page.waitForSelector("#picker", { state: "attached" });
    const pick = async (text) =>
      page.setInputFiles("#picker", {
        name: "sales.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(text),
      });
    await page.route(
      "**/api/review",
      (route) =>
        route.fulfill({
          status: 400,
          json: { error: "Unexpected default content type" },
        }),
      { times: 1 },
    );
    await page.setInputFiles("#picker", {
      name: "styled.xlsx",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("synthetic"),
    });
    await page
      .locator("#error")
      .filter({ hasText: "No verification attempt was used" })
      .waitFor();
    assert.ok(!dispatched.includes("/api/verify"));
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
      await page.click(".findings summary");
      assert.equal(await page.locator(".findings li").count(), excel ? 3 : 2);
      if (excel)
        assert.match(
          await page.locator(".alert").innerText(),
          /opened at 20 and showed 40/,
        );
      const receipt = JSON.parse(await downloadBytes(page, "#receipt"));
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      await page.check("#approve");
      assert.ok(
        (await page.locator(".findings").innerText()).includes(
          receipt.selection.archive,
        ),
      );
      const archive = await downloadBytes(page, "#download");
      assert.equal(
        createHash("sha256").update(archive).digest("hex"),
        receipt.selection.archive,
      );
      await page.click("#restart");
    }
    assert.deepEqual(errors, []);
  },
);
