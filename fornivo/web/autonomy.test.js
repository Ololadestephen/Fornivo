const test = require("node:test"),
  assert = require("node:assert/strict");
const { launchPilot } = require("./tests/pilot-browser.js");

test("An opt-in plan sees the goal alone, runs locally and cannot send the draft", async (t) => {
  const { browser, origin } = await launchPilot(t, false, true);
  const page = await browser.newPage({ viewport: { width: 360, height: 760 } });
  const posts = [];
  page.on("request", (r) => {
    if (r.method() === "POST")
      posts.push([new URL(r.url()).pathname, r.postData()]);
  });
  await page.goto(origin + "/workspace");
  await page.selectOption("#goal", "handoff");
  await page.setInputFiles("#picker", {
    name: "private.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("A,B\n1,2"),
  });
  await page.check("#use-ai");
  assert.ok(await page.isDisabled("#verify"));
  await page.check("#approve");
  await page.click("#verify");
  await page.waitForSelector("#note-body");
  assert.match(await page.innerText("#tool-log"), /AI pick.*receipt/s);
  assert.match(await page.inputValue("#note-body"), /CSV.*2 rows/);
  assert.ok(await page.isDisabled("#download"));
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    360,
  );
  assert.deepEqual(
    posts.map((r) => r[0]),
    ["/api/review", "/api/verify", "/api/ask"],
  );
  assert.equal(posts[2][1], "@plan/handoff");
  await page.click("#restart");
  await page.selectOption("#goal", "safe");
  await page.setInputFiles("#picker", {
    name: "next.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("A,B\n2,3"),
  });
  await page.route("**/api/ask", (r) =>
    r.fulfill({ json: { tools: ["approve", "export"], remaining: 1 } }),
  );
  await page.check("#use-ai");
  await page.check("#approve");
  await page.click("#verify");
  await page.waitForSelector("#download");
  assert.match(await page.textContent("#tool-log"), /AI planning unavailable/);
  assert.ok(await page.isDisabled("#to-box"));
});

test(
  "Real local Calc with mock Fly preserves a historical quote, skips a repeat and traces the new source",
  { skip: process.env.FORNIVO_CALC_TEST !== "1", timeout: 75000 },
  async (t) => {
    const { browser, origin } = await launchPilot(t);
    const page = await browser.newPage();
    const checks = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/api/verify")) checks.push(r.url());
    });
    const earlier = await (
      await page.request.get(origin + "/demo/rate3.zip")
    ).body();
    const pick = () =>
      page.setInputFiles("#picker", {
        name: "Earlier.zip",
        mimeType: "application/zip",
        buffer: earlier,
      });
    await page.goto(origin + "/workspace");
    await page.check("#keep");
    await page.check("#observations");
    await pick();
    await page.check("#approve");
    await page.click("#verify");
    await page.waitForSelector("#download");
    await page.reload();
    await page.selectOption("#goal", "current");
    await pick();
    await page.getByText(/Checked the original ZIP/).waitFor();
    assert.equal(checks.length, 1);
    assert.ok(await page.isDisabled("#verify"));
    await page.click("#restart");
    await page.selectOption("#goal", "explain");
    await page.click("#sample");
    await page
      .getByText(/changed from 3 to 4.*previously refreshed to 30/)
      .waitFor();
    assert.equal(checks.length, 1);
    await page.check("#approve");
    await page.click("#verify");
    await page.waitForSelector("#download");
    assert.match(
      await page.innerText("#tool-log"),
      /previously refreshed to 30.*refreshed to 40/,
    );
    assert.equal(checks.length, 2);
    assert.ok(await page.isDisabled("#download"));
  },
);

test("Bring a trusted receipt to a fresh tab without sending it or spending a check", async (t) => {
  const { browser, origin } = await launchPilot(t);
  const page = await browser.newPage({ viewport: { width: 370, height: 780 } });
  const calls = [];
  page.on("request", (r) => {
    if (r.method() === "POST") calls.push(new URL(r.url()).pathname);
  });
  await page.goto(origin + "/workspace");
  await page.selectOption("#goal", "current");
  await page.setInputFiles("#picker", {
    name: "Matched.zip",
    mimeType: "application/zip",
    buffer: await (await page.request.get(origin + "/demo/matched.zip")).body(),
  });
  await page.waitForSelector("#compare-receipt");
  const upload = (buffer) =>
    page.setInputFiles("#previous-file", {
      name: "Verification.json",
      mimeType: "application/json",
      buffer,
    });
  await upload(Buffer.from("{}"));
  await page.getByText(/Unsupported or incomplete receipt/).waitFor();
  await upload(await (await page.request.get(origin + "/matched.json")).body());
  await page.getByText(/Historical result only/).waitFor();
  assert.match(
    await page.innerText("#prior"),
    /Imported receipt.*VERIFIED ON TESTED ENGINE/,
  );
  assert.match(await page.innerText(".plan"), /Checked the original ZIP/);
  assert.equal(await page.locator("#download").count(), 0);
  assert.ok(await page.isDisabled("#verify"));
  assert.deepEqual(calls, ["/api/review"]);
  assert.equal(await page.evaluate(() => localStorage.length), 0);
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
