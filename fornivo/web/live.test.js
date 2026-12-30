// Mock transport only. Browser sign-in, callbacks, local ledger and ZIP export are real.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const { createHash } = require("node:crypto");

function generatedPair() {
  const raw = execFileSync("python3", [
    "-c",
    `
from tempfile import TemporaryDirectory
from pathlib import Path
from tests.samples import REPORT_PATH,SOURCE_PATH,calculation_sample
import json,base64
with TemporaryDirectory() as folder:
    root=Path(folder)
    calculation_sample(root)
    print(json.dumps({Path(p).name:base64.b64encode((root/p).read_bytes()).decode() for p in (REPORT_PATH,SOURCE_PATH)}))
`,
  ]);
  return Object.entries(JSON.parse(raw)).map(([name, bytes]) => ({
    name,
    buffer: Buffer.from(bytes, "base64"),
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  }));
}

async function selectDirect(page) {
  const rejected = await page.evaluate(async () => {
    const { selection } = await import("./upload.js");
    const file = { name: "sample.xlsx", size: 8 * 1024 * 1024 };
    const zip = { name: "pair.zip", size: 10 };
    return [
      [file],
      [{ ...file, size: file.size + 1 }],
      [zip, file],
      [file, file, file],
      [{ ...file, name: "bad.xlsm" }],
    ].map((files) => {
      try {
        selection(files, null);
        return false;
      } catch {
        return true;
      }
    });
  });
  assert.deepEqual(rejected, [false, true, true, true, true]);
  const [report, source] = generatedPair();
  const input = page.locator("#drop input");
  await input.setInputFiles(report);
  await page.getByText(/This report needs Data Files/).waitFor();
  await input.setInputFiles({ ...source, name: "Wrong.xlsx" });
  await page.getByText(/Expected Scale.xlsx/).waitFor();
  await input.setInputFiles(source);
  await page.getByText("Latest upload", { exact: true }).waitFor();
  await page.click("#work");
  await page.waitForSelector("#drop");
  const transfer = await page.evaluateHandle(
    (files) => {
      const drag = new DataTransfer();
      for (const f of files)
        drag.items.add(new File([new Uint8Array(f.bytes)], f.name));
      return drag;
    },
    [source, report].map((f) => ({ name: f.name, bytes: [...f.buffer] })),
  );
  await page.dispatchEvent("#drop", "drop", { dataTransfer: transfer });
  await transfer.dispose();
}

for (const direct of [true, false])
  test(
    direct
      ? "direct upload, missing source, drop, approval and ZIP roundtrip with mocked Fly"
      : "mock Box and Fly, local picker, review, export and history",
    { timeout: 95000 },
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
        if (!direct && url.origin === "https://account.box.com") {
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
      if (direct) await selectDirect(page);
      else {
        await click("login");
        await page.fill("#client", "testapp");
        await page.fill("#secret", "testsecret");
        await click("connect");
        await page.getByText("May", { exact: true }).click();
        await page.getByText("Forecast.xlsx", { exact: true }).click();
      }
      await page.waitForSelector("[data-op=verify]");
      async function consent() {
        assert.ok(await page.isDisabled("#confirm"));
        await page.check("#whole");
        assert.ok(await page.isDisabled("#confirm"));
        await page.check("#terms");
      }
      await consent();
      await click("verify");
      await page.waitForSelector("[data-op=download]", { timeout: 65000 });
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
      if (direct) {
        assert.equal(receipt.manifest.root, "upload");
        assert.equal(
          receipt.manifest.source.version,
          receipt.manifest.source.sha256,
        );
      } else {
        assert.equal(receipt.manifest.report.id, "20");
        assert.equal(receipt.manifest.source.id, "21");
        assert.equal(receipt.manifest.source.version, "3");
      }
      assert.equal(receipt.manifest.source.path, "Data Files/Scale.xlsx");
      if (process.env.FORNIVO_CALC_TEST === "1") {
        assert.match(receipt.proof.engine, /^LibreOffice [0-9]/);
        assert.equal(receipt.proof.missing.status, "BLOCKED_MISSING_SOURCE");
        assert.equal(
          receipt.proof.bundle.full_update_calculate_all.cells[0].linked,
          3,
        );
        assert.equal(
          receipt.proof.bundle.payload,
          receipt.manifest.archive_sha256,
        );
        console.log(
          direct
            ? "Direct upload, real local Calc, mocked Fly"
            : "Local generated-only Calc with mocked Box HTTPS and Fly",
          receipt.proof.engine.split(" ").slice(0, 2).join(" "),
          receipt.ready,
        );
      }
      await consent();
      const data = await download("download");
      assert.equal(
        createHash("sha256").update(data).digest("hex"),
        receipt.manifest.archive_sha256,
      );
      await page.click("#history");
      await click("open");
      await page.waitForSelector("[data-op=download]");
      if (process.env.FORNIVO_CALC_TEST === "1") {
        assert.ok(await page.isDisabled("#to-box"));
        await consent();
        await click("box");
        await page.click(".save-box .manual summary");
        const [file] = await Promise.all([
          page.waitForEvent("download"),
          page.click(".save-box .links button:last-child"),
        ]);
        assert.deepEqual(fs.readFileSync(await file.path()), data);
        await page.click("[data-close]");
      }
      await page.click("#work");
      if (direct) {
        await page.setInputFiles("#drop input", {
          name: "Delivery.zip",
          mimeType: "application/zip",
          buffer: data,
        });
        await page.getByText("Latest upload", { exact: true }).waitFor();
        assert.equal(await page.locator("[data-op=download]").count(), 0);
        assert.equal(await page.locator(".pick").count(), 2);
        await page.click("#work");
      } else await click("disconnect");
      await page.waitForSelector("[data-op=login]");
      assert.deepEqual(errors, []);
    },
  );
