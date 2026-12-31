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
    assert.match(
      await page.innerText("#save"),
      /live Box test.*ZIP and receipt matched exactly/s,
    );
    assert.equal(
      await page.getAttribute('#save a[href="/releases"]', "href"),
      "/releases",
    );
    await page.locator("fieldset label").last().click();
    assert.equal(
      await page.locator(".cell strong:visible").innerText(),
      "$40,000",
    );
    await page.keyboard.press("ArrowLeft");
    assert.equal(
      await page.locator(".cell strong:visible").innerText(),
      "$20,000",
    );
    assert.deepEqual(dispatched, []);
    await home.getByText("Verify your files").click();
    assert.equal(page.url(), origin + "/workspace");
    assert.equal(await page.locator("#choose svg, #steps i").count(), 0);
    await page
      .getByText("25 shared verification attempts remaining.")
      .waitFor();
    await page.getByRole("button", { name: "Use sample files" }).click();
    await page.waitForSelector("#verify");
    assert.ok(await page.isDisabled("#verify"));
    assert.deepEqual(dispatched, ["/api/review"]);
    await page.locator(".brand").click();
    await home.getByText("Judge demo").click();
    assert.equal(page.url(), origin + "/demo");
    await page.waitForSelector("#investigate");
    assert.deepEqual(dispatched, ["/api/review"]);
    await page.getByText("Review the sample").click();
    await page.waitForSelector("#verify");
    assert.equal(await page.locator("#restart svg").count(), 0);
    assert.equal(page.url(), origin + "/workspace");
    assert.equal(await page.locator("h1").innerText(), "Review the sample");
    assert.ok(await page.isDisabled("#verify"));
    assert.deepEqual(dispatched, ["/api/review", "/api/review"]);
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
        await page.waitForSelector("#investigate");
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
      const timeline = page.locator(".activity");
      assert.ok(await timeline.isVisible());
      assert.ok(await timeline.locator("ol").isVisible());
      assert.equal(await timeline.locator("li").count(), excel ? 5 : 4);
      assert.match(await timeline.innerText(), /Compared fingerprints/);
      assert.match(
        await timeline.innerText(),
        excel
          ? /still showed 20.*Refresh was blocked[\s\S]*Hold the release/
          : /Review the data/,
      );
      await timeline.locator("summary").click();
      assert.ok(await timeline.locator("ol").isHidden());
      await timeline.locator("summary").click();
      assert.match(
        await timeline.innerText(),
        excel ? /Inputs\/Rates.xlsx/ : /same file hash/,
      );
      if (excel) {
        assert.match(
          await timeline.innerText(),
          /1 of 1 displayed value changed/,
        );
        assert.match(
          await timeline.innerText(),
          /include refresh instructions/,
        );
      }
      if (excel) {
        await page.click(".trace summary");
        assert.match(
          await page.innerText(".trace"),
          /displayed 20 without the source.*read 4 from Sheet1!A1/,
        );
        assert.match(await page.innerText(".trace code"), /Rates.xlsx/);
      }
      await page.click(".findings summary");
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
      const recipient = await browser.newPage();
      await recipient.goto(origin + "/releases");
      await recipient.setInputFiles("#pair", [
        { name: "verified.zip", mimeType: "application/zip", buffer: archive },
        {
          name: "Fornivo-receipt.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(receipt)),
        },
      ]);
      await recipient.waitForFunction(
        () =>
          document.querySelector(".release") ||
          document.querySelector("#problem").textContent,
      );
      assert.equal(await recipient.innerText("#problem"), "");
      assert.match(
        await recipient.innerText(".release"),
        excel ? /REFRESH REQUIRED/ : /STRUCTURE VERIFIED/,
      );
      await recipient.close();
      await page.click("#restart");
      if (!excel) {
        await pick("a,b\n1,2");
        await page.waitForSelector("#prior");
        assert.match(await page.innerText("#prior"), /packaged files match/);
        assert.ok(await page.isDisabled("#verify"));
        await page.click("#restart");
        await page.getByText("Forget prior checks in this tab").click();
      }
    }
    assert.deepEqual(errors, []);
  },
);

test("workspace handles unavailable and closed quota without sending files", async (t) => {
  const { browser, origin } = await launchPilot(t);
  const page = await browser.newPage();
  const posts = [];
  page.on("request", (req) => {
    if (req.method() === "POST") posts.push(req.url());
  });
  for (const [state, notice] of [
    ["exhausted", "All shared"],
    ["paused", "Verification is paused"],
    ["ended", "pilot has ended"],
    ["unknown", "count unavailable"],
  ]) {
    await page.route(
      "**/api/availability",
      (route) => route.fulfill({ json: { state, remaining: 0 } }),
      { times: 1 },
    );
    await page.goto(origin + "/workspace");
    await page.locator("#availability").filter({ hasText: notice }).waitFor();
    for (const selector of ["#choose", "#sample", "#picker"])
      assert.equal(await page.isDisabled(selector), state !== "unknown");
    assert.equal(await page.getAttribute("#example", "href"), "/demo");
  }
  assert.deepEqual(posts, []);
});
