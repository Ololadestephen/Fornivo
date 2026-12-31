// Loopback only. The browser exercises real routes with mocked provider transport.
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const { chromium } = require("playwright");

async function launchPilot(t, box = false, questions = false) {
  const server = spawn("python3", ["-m", "tests.pilot_local"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env,
      FORNIVO_BOX_TEST: box ? "mock" : "",
      FORNIVO_ASK_TEST: questions ? "mock" : "",
    },
  });
  t.after(() => server.kill());
  const [line] = await once(server.stdout, "data");
  const origin = line.toString().trim();
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
  });
  t.after(() => browser.close());

  return { browser, origin };
}

async function downloadBytes(page, selector) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.click(selector),
  ]);
  return fs.readFileSync(await file.path());
}
module.exports = { launchPilot, downloadBytes };
