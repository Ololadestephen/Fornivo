// Real browser file handles in private temporary storage, with a mocked folder picker.
// No Box account, remote transfer, live transport or visitor attempts.
const test = require("node:test");
const assert = require("node:assert/strict");
const { launchPilot, downloadBytes } = require("./tests/pilot-browser.js");

test(
  "Box Drive handoff checks every file, cancels cleanly, blocks collisions and offers a manual copy",
  { timeout: 45000 },
  async (t) => {
    const { browser, origin } = await launchPilot(t);
    const page = await browser.newPage({
      viewport: { width: 375, height: 800 },
    });
    const posts = [];
    page.on("request", (r) => {
      if (r.method() === "POST") posts.push(new URL(r.url()).pathname);
    });
    await page.addInitScript(() => {
      window.showDirectoryPicker = async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle(
          "mock-drive",
          { create: true },
        );
    });
    await page.goto(origin + "/workspace");
    assert.equal(await page.locator("#to-box").count(), 0);
    await page.setInputFiles("#picker", {
      name: "weekly.tsv",
      mimeType: "text/tab-separated-values",
      buffer: Buffer.from("units\tprice\n10\t4"),
    });
    await page.check("#approve");
    await page.click("#verify");
    await page.waitForSelector("#to-box");
    assert.ok(await page.isDisabled("#to-box"));
    await page.check("#approve");
    await page.click("#to-box");
    await page.click("[data-pick]");
    await page.waitForSelector("[data-write]");
    assert.ok(
      (await page.locator(".destination").innerText()).includes("mock-drive"),
    );
    await page.click("[data-close]");
    assert.deepEqual(posts, ["/api/review", "/api/verify"]);
    await page.click("#to-box");
    await page.click("[data-pick]");
    await page.click("[data-write]");
    await page.getByText(/All three files matched/).waitFor();
    assert.equal(
      await page
        .locator(".save-box")
        .evaluate((d) => d.scrollWidth <= d.clientWidth),
      true,
    );
    const check = await page.evaluate(async () => {
      const { sha256, saveFolder } = await import("/box-save.js");
      const drive = await window.showDirectoryPicker();
      const [folder] = await Array.fromAsync(drive.values());
      const read = async (name) => (await folder.getFileHandle(name)).getFile();
      const [receipt, guide, zip] = await Promise.all(
        [
          "Verification.json",
          "Recipient instructions.txt",
          "Fornivo-table.zip",
        ].map(read),
      );
      const delivery = {
        receipt: await receipt.text(),
        guide: await guide.text(),
        archive: await sha256(zip),
        filename: zip.name,
      };
      const errors = [];
      for (const [name, blob] of [
        [folder.name, zip],
        ["wrong", new Blob(["wrong"])],
      ]) {
        try {
          await saveFolder(drive, name, delivery, blob);
        } catch (err) {
          errors.push(err.message);
        }
      }
      return {
        errors,
        receipt: JSON.parse(delivery.receipt),
        guide: delivery.guide,
        hash: delivery.archive,
        folders: (await Array.fromAsync(drive.keys())).length,
        files: (await Array.fromAsync(folder.keys())).length,
      };
    });
    assert.equal(check.receipt.zip_sha256, check.hash);
    assert.equal(check.receipt.table.format, "TSV");
    assert.match(check.guide, /STRUCTURE VERIFIED/);
    assert.equal(check.files, 3);
    assert.equal(check.folders, 1);
    assert.match(check.errors[0], /exists/);
    assert.match(check.errors[1], /mismatch/);
    await page.click("[data-close]");
    await page.evaluate(() => {
      window.showDirectoryPicker = undefined;
    });
    await page.click("#to-box");
    assert.equal(await page.locator("[data-pick]").count(), 0);
    const summary = JSON.parse(
      await downloadBytes(page, ".links button:nth-child(2)"),
    );
    assert.deepEqual(summary, check.receipt);
    assert.deepEqual(posts, ["/api/review", "/api/verify", "/api/download"]);
  },
);
