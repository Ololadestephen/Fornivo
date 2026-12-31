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
    assert.match(
      await page.innerText("#decision"),
      /source changed.*without the source/,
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
  assert.match(await page.innerText("#prior"), /Exact ZIP match/);
  assert.match(await page.innerText(".plan"), /Checked the original ZIP/);
  assert.equal(await page.locator("#download").count(), 0);
  assert.ok(await page.isDisabled("#verify"));
  assert.deepEqual(calls, ["/api/review"]);
  assert.equal(await page.evaluate(() => localStorage.length), 0);
});

test("Repacking identical workbooks never implies that the supplied ZIP was checked", async (t) => {
  const { browser, origin } = await launchPilot(t);
  const page = await browser.newPage();
  const calls = [];
  page.on("request", (r) => {
    if (r.method() === "POST") calls.push(new URL(r.url()).pathname);
  });
  const buffer = require("node:child_process").execFileSync("python3", [
    "-c",
    `
import io, sys, zipfile
from tests.budget_record import matched_quote
from fornivo.uploads import unpack
buf = io.BytesIO()
with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
    for path, data in unpack(matched_quote().archive()).items():
        z.writestr(path, data)
sys.stdout.buffer.write(buf.getvalue())`,
  ]);
  await page.goto(origin + "/workspace");
  await page.selectOption("#goal", "current");
  await page.setInputFiles("#picker", {
    name: "Again.zip",
    mimeType: "application/zip",
    buffer,
  });
  await page.waitForSelector("#compare-receipt");
  await page.setInputFiles("#previous-file", {
    name: "Original.json",
    mimeType: "application/json",
    buffer: await (await page.request.get(origin + "/matched.json")).body(),
  });
  await page.getByText(/Different ZIP\./).waitFor();
  assert.match(await page.innerText("#prior"), /files match.*different bytes/);
  assert.doesNotMatch(
    await page.innerText("body"),
    /exact ZIP|Historical result only|No recalculation needed/i,
  );
  assert.equal(await page.locator("#prior a,#prior-receipt").count(), 0);
  assert.ok(await page.isDisabled("#verify"));
  assert.deepEqual(calls, ["/api/review"]);
});

const {
  executeInvestigation,
  reviewSteps,
  nextSteps,
} = require("./agent/workspace.js");
test("A failed worker stops the investigation once and untrusted details render as text", async () => {
  const phase = { textContent: "" };
  let attempts = 0;
  await assert.rejects(
    executeInvestigation({
      phase,
      selection: require("./budget.json").selection,
      verify: async () => {
        attempts++;
        throw Error("failed worker");
      },
    }),
    /failed worker/,
  );
  assert.equal(attempts, 1);
  assert.match(phase.textContent, /No automatic retry/);
  const step = { tool: "compare_versions", detail: "<b>untrusted</b>" };
  assert.ok(
    reviewSteps({ goal: "current", steps: [step] }).includes(
      "&lt;b&gt;untrusted",
    ),
  );
  assert.ok(
    nextSteps({ goal: "current", steps: [step.detail], pause: true }).includes(
      "&lt;b&gt;untrusted",
    ),
  );
});
