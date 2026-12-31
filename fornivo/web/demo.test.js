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
    await page.goto(origin);
    assert.equal(
      await page.getAttribute('#example a[href="/demo#box"]', "href"),
      "/demo#box",
    );
    assert.match(
      await page.innerText("#example"),
      /Fly Box connector.*Five isolated Sprites/s,
    );
    await page.click('nav a[href="#save"]');
    await page.click('#save a[href="/demo#box"]');
    await page.waitForSelector("#compare");
    assert.equal(page.url(), origin + "/demo#box");
    await page
      .getByRole("heading", { name: "Saved to Box. Reopened intact." })
      .waitFor();
    assert.ok(
      await page
        .locator("#box-title")
        .evaluate(
          (element) => element.getBoundingClientRect().bottom < innerHeight,
        ),
    );
    await page.goto(origin);
    await page.click('#example a[href="/demo"]');
    await page.waitForSelector("#investigate");
    assert.ok(await page.isHidden("#quiz"));
    assert.equal(await page.innerText("#opening-price"), "$20,000");
    await page.focus("#investigate");
    await page.keyboard.press("Enter");
    assert.equal(await page.innerText("#verdict-title"), "Hold the quote");
    assert.match(await page.innerText("#reason"), /\$20,000.*\$40,000/);
    assert.match(await page.innerText("#dependency"), /Inputs\/Rates.xlsx/);
    assert.match(await page.innerText("#prior-version"), /\$10,000/);
    await page.click("#ask-recording summary");
    assert.equal(
      await page.innerText("#question-text"),
      "What should the recipient do before using the figures?",
    );
    assert.match(
      await page.innerText("#client-note"),
      /Refresh trusted links.*\$40,000/,
    );
    await page.getByRole("button", { name: "Which ZIP?" }).click();
    assert.match(await page.innerText("#client-note"), /earlier one.*\$30,000/);
    await page.getByRole("button", { name: "Who can see it?" }).click();
    assert.match(await page.innerText("#client-note"), /full workbooks/);
    await page.click("#again");
    await page.click("#investigate");
    assert.ok(await page.isHidden("#client-note"));
    assert.equal(
      await page.textContent("#responses [aria-pressed=true]"),
      "Client note",
    );
    await page.click("#show-change");
    await page.waitForSelector("#versions");
    assert.match(await page.innerText("#versions"), /Outdated/);
    await page.click('nav a[href="#investigation"]');
    await page.click("#again");
    assert.ok(await page.isHidden("#verdict"));
    const summary = await (
      await page.request.get(origin + "/demo.json")
    ).json();
    assert.ok(await page.isHidden("#box"));
    assert.ok(await page.isHidden("#history"));
    assert.ok(await page.isHidden("#proof"));
    await page.click("#method summary");
    assert.match(await page.innerText("#proof"), /Independent Sprites\s+5/);
    assert.match(await page.innerText("#proof"), /Calc profiles\s+9/);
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
    await page.click('nav a[href="#history"]');
    await page.waitForSelector("#before");
    assert.ok(await page.isHidden("#review-new"));
    assert.match(await page.innerText("#change-note"), /\$30,000/);
    await page.click("#before");
    const releases = page.locator("#versions");
    assert.match(await releases.innerText(), /Not yet created/);
    assert.doesNotMatch(await releases.innerText(), /Outdated/);
    await page.focus("#after");
    await page.keyboard.press("Enter");
    assert.deepEqual(await releases.locator("td").allTextContents(), [
      "3",
      "4",
      "20",
      "20",
      "20",
      "20",
      "30",
      "40",
      "Outdated",
      "Current at check",
      "Refresh required",
      "Refresh required",
    ]);
    assert.match(await page.innerText("#change-decision"), /outdated/);
    assert.match(await page.innerText("#change-note"), /\$10,000/);
    await page.click("#review-new");
    await page.waitForSelector(".connector-run");
    assert.match(await page.innerText("#connector-date"), /30 Dec 2026/);
    assert.match(
      await page.innerText("#retrieve"),
      /10 version-pinned downloads/,
    );
    assert.match(
      await page.innerText("#box"),
      /Visitors sign in.*OAuth.*private Fly connector/s,
    );
    assert.match(
      await page.innerText("#isolation"),
      /5 independent Sprites.*9 Calc profiles.*no Box grants/,
    );
    assert.match(await page.innerText("#readback"), /3 saved files/);
    await page.click("#connector-proof summary");
    assert.deepEqual(
      await page.locator("#connector-pins dd").allTextContents(),
      [
        summary.cases.rate4.files["Report.xlsx"],
        summary.cases.rate4.files["Inputs/Rates.xlsx"],
        summary.cases.rate4.zip,
        summary.box_save.readback_sha256["Fornivo-refresh-required.zip"],
        summary.oauth_reopen.download_sha256["Fornivo-refresh-required.zip"],
      ],
    );
    const code = page.locator("#connector-proof a[target=_blank]");
    assert.equal(await code.count(), 4);
    for (const link of await code.all()) {
      const url = new URL(await link.getAttribute("href"));
      assert.equal(url.origin, "https://github.com");
      assert.match(
        url.pathname,
        /^\/Ololadestephen\/Fornivo\/blob\/[a-f0-9]{40}\/(gate0|fornivo)\/\w+.py$/,
      );
    }
    await page.click("#connector-proof summary");
    await page.click('nav a[href="#history"]');
    await page.click(".release-table summary");
    const hashes = await page.locator("#version-hashes dd").allTextContents();
    assert.equal(hashes.at(-1), summary.cases.rate3.zip);
    assert.ok(hashes.includes(summary.cases.rate4.zip));
    await page.click("#inspect-replay");
    assert.equal(await page.locator("#pick").inputValue(), "replay");
    assert.equal(await page.innerText("#refreshed"), "?");
    await page.click("#cases button[value=rate3]");
    await page.click('nav a[href="#box"]');
    await page.waitForSelector("#compare");
    assert.ok(await page.isHidden("#quiz"));
    assert.match(await page.innerText("#reopen-date"), /31 Dec 2026/);
    assert.match(await page.innerText("#save-checks"), /access revoked/);
    assert.equal(await page.locator("#saved-files summary span").count(), 2);
    assert.equal(await page.getAttribute("#recipient a", "href"), "/releases");
    assert.equal(page.url(), origin + "/demo#box");
    assert.equal(await page.locator("#saved-files details").count(), 3);
    for (const [name, hash] of Object.entries(
      summary.oauth_save.payload_sha256,
    )) {
      const item = page
        .locator("#saved-files details")
        .filter({ hasText: name });
      await item.locator("summary").click();
      assert.equal(
        await item.locator("code").innerText(),
        (summary.oauth_reopen.download_sha256[name]
          ? "Saved and reopened SHA-256 "
          : "Upload SHA-256 ") + hash,
      );
      await item.locator("summary").click();
    }
    await page.focus("#compare");
    await page.keyboard.press("Enter");
    await page
      .getByText(/SHA-256 match with the ZIP reopened from Box/)
      .waitFor();
    assert.equal(await page.getAttribute("#match", "data-result"), "matched");
    assert.match(await page.innerText("#match"), /Both workbooks match/);
    assert.match(
      await page.locator("#match").innerText(),
      /Refresh required.*20.*40/,
    );
    assert.equal(await page.locator("#saved-files code:visible").count(), 0);
    await page.click('nav a[href="#cases-start"]');
    assert.equal(await page.locator("#counter").innerText(), "0 of 5 explored");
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
      const quote = await page.innerText("#quote");
      assert.ok(
        quote.includes(
          actual === "Blocked" ? "Hold the quote" : "$" + actual + ",000",
        ),
      );
      if (key === "rate4")
        assert.match(quote, /\$20,000 on open, \$40,000 after refresh/);
      assert.equal(await page.isVisible("#rate4-save"), key === "rate4");
      if (key === "rate4")
        assert.match(
          await page.locator("#answer").innerText(),
          /prediction was 20/,
        );
      await page.click("#evidence summary");
      assert.equal(await page.locator("#case-trail li").count(), 3);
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
      "#box",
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
    await page.click('nav a[href="#box"]');
    await page.click("#compare");
    await page.getByText(/Couldn’t confirm a match/).waitFor();
    assert.equal(
      await page.getAttribute("#match", "data-result"),
      "unconfirmed",
    );
    await page.goBack();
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
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(origin + "/demo#box");
    await page.locator("#compare").waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(page.url(), origin + "/demo#box");
    assert.ok(
      await page.locator("#box-title").evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom < innerHeight;
      }),
    );
    for (const item of await page.locator("#saved-files summary").all())
      await item.click();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      320,
    );
    await page.goto(origin + "/demo#history");
    await page.click(".release-table summary");
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      320,
    );
    await page.route(
      "**/demo.json",
      (route) => {
        const changed = structuredClone(summary);
        changed.cases.replay.files["Inputs/Rates.xlsx"] =
          changed.cases.rate4.files["Inputs/Rates.xlsx"];
        return route.fulfill({ json: changed });
      },
      { times: 1 },
    );
    await page.reload();
    await page.getByText(/Couldn’t load the recorded checks/).waitFor();
    assert.ok(await page.isHidden("#history"));
    for (const patch of [
      { versions_matched: false },
      { new_calculation: true },
      { token_revoked: false },
      {
        download_sha256: {
          ...summary.oauth_reopen.download_sha256,
          "Verification.json": "0".repeat(64),
        },
      },
    ]) {
      await page.route(
        "**/demo.json",
        (route) =>
          route.fulfill({
            json: {
              ...summary,
              oauth_reopen: { ...summary.oauth_reopen, ...patch },
            },
          }),
        { times: 1 },
      );
      await page.reload();
      await page.getByText(/Couldn’t load the recorded checks/).waitFor();
      assert.ok(await page.isHidden("#box"));
    }
    await page.route("**/demo.json", (route) => {
      summary.oauth_save.payload_sha256["Verification.json"] = "0".repeat(64);
      return route.fulfill({ json: summary });
    });
    await page.reload();
    await page.getByText(/Couldn’t load the recorded checks/).waitFor();
    assert.ok(await page.isHidden("#compare"));
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
  },
);

test("A matching quote downloads a checkable local receipt without jobs or a new Box call", async (t) => {
  const { checkPair } = require("./receipt.js");
  const { browser, origin } = await launchPilot(t);
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  const unexpected = [];
  await page.route("**/*", (r) => {
    const req = r.request(),
      url = new URL(req.url());
    if (
      req.method() === "GET" &&
      url.origin === origin &&
      !url.pathname.startsWith("/api/")
    )
      return r.continue();
    unexpected.push(url.pathname);
    return r.abort();
  });
  await page.goto(origin + "/demo");
  await page.click('#brief a[href="#matched"]');
  await page.waitForSelector("#pair-title");
  assert.equal(await page.innerText("#pair-title"), "Prepare the release");
  assert.deepEqual(
    await page.locator("#matched dd").allTextContents(),
    Array(3).fill("$30,000"),
  );
  assert.match(
    await page.innerText("#pair-engine"),
    /Local receipt.*LibreOffice/,
  );
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    320,
  );
  const zip = new Blob([await downloadBytes(page, "#pair-zip")]);
  const doc = new Blob([await downloadBytes(page, "#pair-receipt")]);
  assert.equal((await checkPair(zip, doc)).status, "VERIFIED ON TESTED ENGINE");
  await page.click('#matched a[href="#investigation"]');
  await page.click("#investigate");
  await page.click('#verdict a[href="#matched"]');
  await page.goBack();
  assert.equal(await page.innerText("#verdict-title"), "Hold the quote");
  await page.route("**/demo/matched.zip", (r) =>
    r.fulfill({ body: "changed" }),
  );
  await page.goto(origin + "/demo#matched");
  await page.reload();
  await page.getByText(/Couldn’t confirm this pair/).waitFor();
  assert.ok(await page.isHidden("#pair-body"));
  assert.deepEqual(unexpected, []);
});

test("Connector replay refuses a different workbook pin even when the ZIP matches", async (t) => {
  const { browser, origin } = await launchPilot(t);
  const page = await browser.newPage();
  const summary = structuredClone(require("./demo.json"));
  summary.cases.rate4.files["Inputs/Rates.xlsx"] = "0".repeat(64);
  await page.route("**/demo.json", (r) => r.fulfill({ json: summary }));
  await page.goto(origin + "/demo#box");
  await page.click("#compare");
  await page.waitForSelector('#match[data-result="unconfirmed"]');
  assert.match(await page.innerText("#match"), /Couldn’t confirm/);
});

test("Recorded recovery checks both ZIPs, pauses on ambiguity and never guesses a rate", async (t) => {
  const { browser, origin } = await launchPilot(t);
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  const unexpected = [];
  await page.route("**/*", (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (
      url.origin !== origin ||
      req.method() !== "GET" ||
      url.pathname.startsWith("/api/")
    ) {
      unexpected.push(url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(origin + "/demo");
  await page.click('#brief a[href="#lost"]');
  await page.click("#recover-demo");
  await page.waitForSelector(".source-choice");
  assert.equal(await page.locator(".source-choice").count(), 2);
  assert.ok(await page.isHidden("#selection-result"));
  assert.equal(
    await page.locator(".source-choice[aria-pressed=true]").count(),
    0,
  );
  for (const [i, total] of ["$30,000", "$40,000"].entries()) {
    await page.locator(".source-choice").nth(i).click();
    assert.ok((await page.innerText("#selection-result")).includes(total));
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      360,
    );
  }
  await page.click('#lost a[href="#matched"]');
  await page.click("#matched .sample-note summary");
  assert.match(await page.innerText("#matching-note"), /\$30,000/);
  await page.click('#matched a[href="#investigation"]');
  await page.click("#investigate");
  await page.click("#verdict .sample-note summary");
  assert.match(await page.innerText("#quote-note"), /\$40,000/);
  await page.route("**/example.zip", (route) =>
    route.fulfill({ body: "changed" }),
  );
  await page.goto(origin + "/demo#lost");
  await page.reload();
  await page.click("#recover-demo");
  await page.getByText(/Could not verify both/).waitFor();
  assert.equal(await page.locator(".source-choice").count(), 0);
  assert.deepEqual(unexpected, []);
});
