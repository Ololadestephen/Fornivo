const test = require("node:test"),
  assert = require("node:assert/strict");
const { locateSources } = require("./agent/recovery.js");
function entry(path, body = "x") {
  const file = new File([body], path.split("/").at(-1));
  return Object.assign(file, { webkitRelativePath: "Selected/" + path });
}
test("Local recovery compares only exact names, keeps conflicts and recognizes prior bytes", async () => {
  const old = entry("Archive/Costs.xlsx"),
    current = entry("Inputs/Costs.xlsx", "y");
  const target = "Inputs/Costs.xlsx";
  const [hint] = await locateSources(target, [old]);
  const decoy = {
    name: "other.xlsx",
    arrayBuffer() {
      throw new Error("unrelated file read");
    },
  };
  const found = await locateSources(
    target,
    [decoy, old, current],
    new Set([hint.hash]),
  );
  assert.deepEqual(
    found.map((c) => [c.path, c.exact, c.known]),
    [
      [target, true, false],
      ["Archive/Costs.xlsx", false, true],
    ],
  );
  assert.equal(found[1].file, old);
  assert.deepEqual(await locateSources(target, [entry("costs.xlsx")]), []);
});
test("Recovery fails closed on unsafe paths, oversized candidates and broad searches", async () => {
  for (const entries of [
    [entry("../Costs.xlsx")],
    [entry("Costs.xlsx", "")],
    [entry("Costs.xlsx", "x".repeat(2097153))],
    Array(9).fill(entry("Costs.xlsx")),
    Array(501).fill({}),
  ])
    await assert.rejects(locateSources("Costs.xlsx", entries));
});

test("Missing dependency pauses for a local decision and only the confirmed pair reaches mock Fly", async (t) => {
  const { launchPilot } = require("./tests/pilot-browser.js");
  const { browser, origin } = await launchPilot(t);
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  const posts = [];
  page.on("request", (req) => {
    if (req.method() === "POST")
      posts.push([
        new URL(req.url()).pathname,
        JSON.parse(decodeURIComponent(req.headers()["x-files"])),
      ]);
  });
  const { execFileSync } = require("node:child_process");
  const [report, source] = JSON.parse(
    execFileSync("python3", [
      "-c",
      "from gate0.fixture import package;import json,base64;print(json.dumps([base64.b64encode(package(4)[f]).decode() for f in ('Report.xlsx','Inputs/Rates.xlsx')]))",
    ]),
  );
  await page.goto(origin + "/workspace");
  await page.setInputFiles("#picker", {
    name: "Report.xlsx",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(report, "base64"),
  });
  await page.waitForSelector("#search");
  await page.evaluate((s) => {
    const picker = document.querySelector("#directory");
    const files = new DataTransfer();
    for (const path of [
      "Archive/Rates.xlsx",
      "Inputs/Rates.xlsx",
      "Secret.xlsx",
    ]) {
      const file = new File(
        [
          path.startsWith("Inputs")
            ? Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
            : "other",
        ],
        path.split("/").at(-1),
      );
      Object.defineProperty(file, "webkitRelativePath", {
        value: "Selection/" + path,
      });
      files.items.add(file);
    }
    picker.files = files.files;
    picker.dispatchEvent(new Event("change"));
  }, source);
  await page.waitForSelector(".candidate");
  assert.equal(await page.locator(".candidate").count(), 2);
  assert.equal(posts.length, 1);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.locator(".candidate").filter({ hasText: "Exact path" }).click();
  await page.waitForSelector("#verify");
  assert.deepEqual(
    posts.map((p) => p[0]),
    ["/api/review", "/api/review"],
  );
  assert.deepEqual(posts[1][1], [
    { name: "Report.xlsx", size: Buffer.from(report, "base64").length },
    { name: "Rates.xlsx", size: Buffer.from(source, "base64").length },
  ]);
  for (const bytes of [report, source])
    assert.ok(
      (await page.innerText("#stage")).includes(
        require("node:crypto")
          .createHash("sha256")
          .update(Buffer.from(bytes, "base64"))
          .digest("hex"),
      ),
    );
  assert.ok(await page.isDisabled("#verify"));
});
