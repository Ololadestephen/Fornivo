const test = require("node:test");
const assert = require("node:assert/strict");
const { launchPilot } = require("./tests/pilot-browser.js");

test("Recipient demo uses two real archives, flags a switched receipt and recovers without a job", async (t) => {
  const { browser, origin } = await launchPilot(t);
  const page = await browser.newPage({ viewport: { width: 375, height: 800 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("request", (req) => {
    if (req.method() !== "GET" || req.url().includes("/api/"))
      errors.push(req.url());
  });
  await page.goto(origin + "/demo#recipient");
  await page.getByText("Try the recipient check").click();
  await page.waitForSelector(".comparison");
  assert.match(await page.innerText(".comparison"), /\+10 \(\+33.33%\)/);
  assert.equal(await page.locator(".release").count(), 2);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await page.click("#mix");
  await page.getByText(/ZIP mismatch/).waitFor();
  assert.equal(await page.locator(".comparison").count(), 0);
  await page.click("#mix");
  await page.waitForSelector(".comparison");
  await page.click("#clear");
  assert.equal(await page.locator(".release").count(), 0);
  const safe = await page.evaluate(async () => {
    const { releaseView } = await import("/release-view.js");
    const container = document.createElement("div");
    const hostile = '<img src="x" onerror="alert(1)">';
    container.innerHTML = releaseView(
      {
        label: hostile,
        files: [{ name: hostile, pin: "a" }],
        status: "REFRESH REQUIRED",
        cells: [{ name: hostile, open: hostile, refresh: "10", saved: "9" }],
        engine: hostile,
        pins: [{ name: hostile, id: "1", version: "12" }],
      },
      0,
    );
    return (
      !container.querySelector("img") && container.textContent.includes(hostile)
    );
  });
  assert.ok(safe);
  assert.deepEqual(errors, []);
});
test("Mocked Box sign-in requires explicit version approval and never uses a verification attempt", async (t) => {
  const { browser, origin } = await launchPilot(t, true);
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  const posts = [];
  page.setDefaultTimeout(7000);
  page.on("request", (req) => {
    if (req.method() === "POST") posts.push(new URL(req.url()).pathname);
  });
  await page.context().route("https://account.box.com/**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    assert.equal(params.get("scope"), "root_readwrite");
    await route.fulfill({
      status: 302,
      headers: {
        location:
          origin + "/box/callback?state=" + params.get("state") + "&code=mock",
      },
      body: "",
    });
  });
  await page.goto(origin + "/releases");
  await page.click("#cloud");
  assert.match(await page.innerText("dialog"), /read and write access/);
  assert.match(await page.innerText("dialog"), /only reads/);
  await page.click("#connect");
  await page.getByText("My reports", { exact: true }).click();
  await page.getByText(/Version 21/).waitFor();
  assert.deepEqual(posts, [
    "/api/box/read-begin",
    "/api/box/read-connect",
    "/api/box/read-folders",
  ]);
  await page.getByText("Check these two files").click();
  await page.waitForSelector(".release");
  assert.match(await page.innerText(".release"), /REFRESH REQUIRED/);
  assert.match(await page.innerText("#notice"), /Box access revoked/);
  await page.click(".release summary");
  assert.match(
    await page.locator(".release details").textContent(),
    /JSON receipt[a-f0-9]{64}/,
  );
  assert.equal(posts.length, 4);
  assert.equal(posts.at(-1), "/api/box/read-open");
  await page.evaluate(async () => {
    const { reopenBox } = await import("/box-reopen.js");
    reopenBox(document.querySelector("dialog"), () => {
      throw new Error("Unexpected read");
    });
  });
  await page.click("#connect");
  await page.getByText("My reports", { exact: true }).waitFor();
  const cancelled = page.waitForResponse((r) =>
    r.url().endsWith("/read-cancel"),
  );
  await page.keyboard.press("Escape");
  assert.equal((await cancelled).status(), 200);
  assert.equal(posts.filter((p) => p.endsWith("read-open")).length, 1);
  assert.equal(
    (await (await page.request.get(origin + "/api/availability")).json())
      .remaining,
    25,
  );
});
