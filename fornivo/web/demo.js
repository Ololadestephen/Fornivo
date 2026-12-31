import { quoteFacts } from "./agent/quote-facts.js";
import { constraint } from "./agent/probes.js";
import { mountComparison } from "./agent/compare-plans.js";
import { loadBudget } from "./agent/budget.js";
import { setupInvestigation, loadMatch } from "./agent/investigation.js";
import { mountLost } from "./agent/cases.js";
import { setupHistory } from "./agent/history.js";
import { checkArchive, sha256 } from "./receipt.js";

const scenarios = {
  rate3: {
    label: "Rate 3",
    title: "The supplier changed the rate",
    context:
      "The quote covers 10 days. The daily rate rose from 2 to 3 in Rates.xlsx. All figures are in thousands of dollars.",
    decision: "Refresh required",
    note: "Extract both workbooks together and refresh the link before sending the quote.",
    archive: "/demo/rate3.zip",
  },
  rate4: {
    label: "Rate 4",
    title: "A new version arrives",
    context:
      "The rate in Box rose again, from 3 to 4. The new ZIP contains the same 10-day quote.",
    decision: "Refresh required",
    note: "The earlier receipt only covers rate 3. Include the new source and ask the client to refresh.",
    archive: "/example.zip",
  },
  missing: {
    label: "Missing source",
    title: "Only the report arrives",
    context:
      "The client received Report.xlsx without its source, Inputs/Rates.xlsx.",
    decision: "Blocked by a missing file",
    note: "Include Inputs/Rates.xlsx so the client can refresh the quote.",
  },
  replay: {
    label: "Replay the old ZIP",
    title: "Which version travels?",
    context:
      "Box now holds rate 4. An offline Sprite opened the original 10-day quote packaged with rate 3.",
    decision: "The old ZIP still needs a refresh",
    note: "Calc used the rate inside the earlier ZIP. Its receipt still applies to that version.",
    archive: "/demo/rate3.zip",
  },
  fresh: {
    label: "Fresh report",
    title: "What if the saved value is current?",
    context:
      "This 10-day quote was saved with rate 3. The linked source still holds 3.",
    decision: "The values match in Calc",
    note: "The saved total agrees with the linked rate in this release.",
  },
};
const keys = Object.keys(scenarios);
const byId = (id) => document.getElementById(id);
const seen = new Set();
let data;
let active;
let pending;

function select(key, focus = true) {
  pending?.abort();
  active = key;
  const scenario = scenarios[key],
    sample = data.cases[key];
  byId("pick").value = key;
  for (const button of byId("cases").children) {
    button.setAttribute(
      "aria-current",
      button.value === key ? "step" : "false",
    );
  }
  byId("case-title").textContent = scenario.title;
  byId("context").textContent = scenario.context;
  byId("cell").textContent = data.cell;
  byId("saved").textContent = sample.saved;
  byId("opened").textContent = sample.opened;
  byId("refreshed").textContent = "?";
  byId("refreshed").classList.remove("blocked");
  byId("quiz").hidden = false;
  byId("result").hidden = true;
  byId("evidence").open = false;
  byId("download-status").textContent = "";
  if (focus) byId("case-title").focus();
}

function showRecap() {
  const { rate3, rate4, missing, replay, fresh } = data.cases;
  const sameReport = [rate4, missing, replay].every(
    (c) => c.files["Report.xlsx"] === rate3.files["Report.xlsx"],
  );
  if (!sameReport || rate3.zip !== replay.zip) throw new Error();
  byId("comparison").textContent =
    `Both quotes opened at ${rate4.opened}. Refreshing the same report with different rate files produced ${rate3.refreshed} and ${rate4.refreshed}.`;
  showFields(byId("findings"), [
    ["Rate 3", rate3.refreshed],
    ["Rate 4", rate4.refreshed],
    ["Missing source", missing.refreshed ?? "Blocked"],
    ["Earlier ZIP offline", replay.refreshed],
    ["Separate fresh report", fresh.refreshed],
  ]);
}

function updateProgress() {
  byId("recap").hidden = seen.size !== keys.length;
  byId("counter").textContent = `${seen.size} of ${keys.length} explored`;
  for (const button of byId("cases").children) {
    const done = seen.has(button.value);
    button.classList.toggle("seen", done);
    button.setAttribute(
      "aria-label",
      button.textContent + (done ? ", explored" : ""),
    );
  }
  for (const option of byId("pick").options) {
    option.textContent =
      scenarios[option.value].label +
      (seen.has(option.value) ? " (explored)" : "");
  }
}
function date(value) {
  return new Date(value).toLocaleDateString("en-GB", {
    dateStyle: "medium",
    timeZone: "UTC",
  });
}
function showConnectorRun() {
  const run = data.connector_run;
  const save = data.box_save;
  const hashes = save.readback_sha256;
  if (
    run.provider !== "Box" ||
    run.currentness_at_check !== "CURRENT" ||
    run.recorded.slice(0, 10) !== "2026-12-30" ||
    save.recorded.slice(0, 10) !== "2026-12-30" ||
    run.workers !== 5 ||
    run.calc_profiles !== 9 ||
    run.version_pinned_downloads !== 10 ||
    run.worker_box_grants !== 0 ||
    run.worker_internet !== false ||
    run.rate4_zip !== data.cases.rate4.zip ||
    hashes["Fornivo-refresh-required.zip"] !== run.rate4_zip ||
    save.originals_unchanged !== true ||
    save.private_folder !== true ||
    Object.keys(hashes).length !== 3
  )
    throw new Error();
  byId("connector-date").textContent = date(run.recorded);
  byId("retrieve").textContent =
    `${run.version_pinned_downloads} version-pinned downloads.`;
  byId("isolation").textContent =
    `${run.workers} independent Sprites, ${run.calc_profiles} Calc profiles, no Box grants or internet.`;
  byId("readback").textContent =
    `All ${Object.keys(hashes).length} saved files matched.`;
  showFields(byId("connector-pins"), [
    ["Report.xlsx · SHA-256", data.cases.rate4.files["Report.xlsx"]],
    [
      "Inputs/Rates.xlsx · SHA-256",
      data.cases.rate4.files["Inputs/Rates.xlsx"],
    ],
    ["Original rate 4 ZIP · SHA-256", run.rate4_zip],
    ["Connector download · SHA-256", hashes["Fornivo-refresh-required.zip"]],
    [
      "Visitor OAuth download · SHA-256",
      data.oauth_reopen.download_sha256["Fornivo-refresh-required.zip"],
    ],
  ]);
  showFields(byId("proof"), [
    ["Check date", run.recorded.slice(0, 10) + " UTC"],
    ["Version-pinned Box downloads", run.version_pinned_downloads],
    ["Independent Sprites", run.workers],
    ["Calc profiles", run.calc_profiles],
    ["Engine", data.engine],
    ["Rate 4 ZIP SHA-256", run.rate4_zip],
    [
      "Box readback",
      Object.keys(hashes).length +
        " files matched on " +
        save.recorded.slice(0, 10) +
        " UTC",
    ],
  ]);
}

function evidence(sample) {
  byId("engine").textContent =
    `${data.engine}, ${sample.observed.slice(0, 10)} at ${sample.observed.slice(11, 19)} UTC. Each case ran on a separate Fly Sprite with external network access blocked.`;
  const trail = [
    `Opened ${data.cell} at ${sample.opened}. The saved value was ${sample.saved}.`,
    sample.refreshed === null
      ? "Blocked the check because the linked source was missing."
      : `Read rate ${sample.source} from the linked workbook and recalculated to ${sample.refreshed}.`,
    scenarios[active].decision,
  ];
  byId("case-trail").replaceChildren(
    ...trail.map((text) => {
      const row = document.createElement("li");
      row.textContent = text;
      return row;
    }),
  );
  const fields = [
    ["Formula", data.formula],
    ...Object.entries(sample.files).map(([name, hash]) => [
      name + " SHA-256",
      hash,
    ]),
  ];
  if (sample.zip) fields.push(["ZIP SHA-256", sample.zip]);
  showFields(byId("hashes"), fields);
  byId("archive").hidden = !sample.zip;
  byId("archive").disabled = false;
}

function showFields(rows, fields) {
  rows.replaceChildren();
  for (const [label, value] of fields) {
    const term = document.createElement("dt"),
      detail = document.createElement("dd");
    term.textContent = label;
    detail.textContent = value;
    rows.append(term, detail);
  }
}
function quoteExample({ opened, refreshed }) {
  const dollars = (units) =>
    (Number(units) * 1000).toLocaleString("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 0,
    });
  if (refreshed === null)
    return `${dollars(opened)} is visible, but the supplier’s rate is missing. Hold the quote.`;
  if (refreshed === opened)
    return `${dollars(opened)} both before and after refresh. Confirm the rate with your supplier.`;
  return `${dollars(opened)} on open, ${dollars(refreshed)} after refresh.`;
}

function reveal(prediction) {
  const scenario = scenarios[active],
    sample = data.cases[active];
  const actual = sample.refreshed ?? "Blocked";
  byId("refreshed").textContent = actual;
  byId("refreshed").classList.toggle("blocked", actual === "Blocked");
  byId("answer").textContent = !prediction
    ? "Recorded result"
    : prediction === actual
      ? "You called it."
      : `Your prediction was ${prediction}. The recorded result was ${actual === "Blocked" ? "blocked" : actual}.`;
  byId("decision").textContent = scenario.decision;
  byId("note").textContent = scenario.note;
  byId("quote").textContent = quoteExample(sample);
  byId("rate4-save").hidden = active !== "rate4";
  byId("quiz").hidden = true;
  byId("result").hidden = false;
  seen.add(active);
  updateProgress();
  evidence(sample);
  byId("next").hidden = seen.size === keys.length;
  byId("finish").hidden = seen.size !== keys.length;
  byId("feedback").focus();
}

const releaseFiles = {
  "Fornivo-refresh-required.zip":
    "The unchanged report and its linked source. Extract both files together and refresh trusted links before using the figures.",
  "Verification.json":
    "The verification receipt records which files were checked and what Calc displayed.",
  "Recipient instructions.txt":
    "Refresh required. Saving to Box leaves the report’s saved value intact.",
};

function validateReopen(saved) {
  const record = data.oauth_reopen;
  const hashes = record.download_sha256;
  const names = ["Fornivo-refresh-required.zip", "Verification.json"];
  if (
    record.versions_matched !== true ||
    record.token_revoked !== true ||
    record.new_calculation !== false ||
    Object.keys(hashes).length !== names.length ||
    names.some((name) => hashes[name] !== saved[name])
  )
    throw new Error();
  return record;
}

function showBoxRelease() {
  const save = data.oauth_save;
  const payloads = save.payload_sha256;
  const readback = data.box_save.readback_sha256;
  if (
    save.originals_unchanged !== true ||
    save.private_folder !== true ||
    save.token_revoked !== true ||
    data.cases.rate4.status !== "REFRESH_REQUIRED" ||
    save.confirmed_by_box.join() !== "version,size,sha1" ||
    Object.keys(payloads).length !== 3 ||
    Object.keys(releaseFiles).some(
      (name) => !payloads[name] || payloads[name] !== readback[name],
    )
  )
    throw new Error();

  const reopen = validateReopen(payloads);
  byId("reopen-date").textContent = `Visitor OAuth · ${date(reopen.recorded)}`;
  byId("save-date").textContent = `Saved ${date(save.recorded)} · Rate 4`;
  for (const [name, description] of Object.entries(releaseFiles)) {
    const item = document.createElement("details");
    const label = document.createElement("summary");
    const note = document.createElement("p");
    const hash = document.createElement("code");
    label.textContent = name;
    note.textContent = description;
    const matched = Object.hasOwn(reopen.download_sha256, name);
    if (matched) {
      const badge = document.createElement("span");
      badge.textContent = "Matched";
      label.append(badge);
    }
    hash.textContent =
      (matched ? "Saved and reopened SHA-256 " : "Upload SHA-256 ") +
      payloads[name];
    item.append(label, note, hash);
    byId("saved-files").append(item);
  }
  byId("save-checks").textContent =
    "Box access revoked. Only the ZIP and receipt were downloaded.";
  byId("compare").onclick = compareSample;
}

async function checkedArchive(path, expected, signal) {
  const response = await fetch(path, { signal, redirect: "error" });
  if (!response.ok) throw new Error();
  const blob = await response.blob();
  if ((await sha256(blob)) !== expected) throw new Error();
  return blob;
}

async function compareSample() {
  const button = byId("compare");
  const message = byId("match");
  button.disabled = true;
  message.removeAttribute("data-result");
  message.textContent = "Checking the sample in your browser…";
  try {
    const response = await fetch(scenarios.rate4.archive, {
      redirect: "error",
      credentials: "omit",
    });
    if (!response.ok) throw new Error();
    const { opened, refreshed, files } = data.cases.rate4;
    const pair = await checkArchive(await response.blob(), {
      archive:
        data.oauth_reopen.download_sha256["Fornivo-refresh-required.zip"],
      report: files["Report.xlsx"],
      source: files["Inputs/Rates.xlsx"],
    });
    if (pair.files.some((file) => files[file.name] !== file.pin))
      throw new Error();
    message.dataset.result = "matched";
    message.textContent = `SHA-256 match with the ZIP reopened from Box. Both workbooks match the connector’s original files. Refresh required. Calc opened at ${opened} and refreshed to ${refreshed}.`;
  } catch {
    message.dataset.result = "unconfirmed";
    message.textContent =
      "Couldn’t confirm a match with the recorded ZIP. Try again.";
  } finally {
    button.disabled = false;
  }
}

async function saveArchive() {
  const sample = data.cases[active],
    scenario = scenarios[active];
  const button = byId("archive"),
    message = byId("download-status");
  pending = new AbortController();
  const { signal } = pending;
  button.disabled = true;
  message.textContent = "Comparing the ZIP with the recorded hash…";
  try {
    const blob = await checkedArchive(scenario.archive, sample.zip, signal);
    if (signal.aborted) return;
    const link = document.createElement("a");
    link.download = `Fornivo-rate-${sample.source}-refresh-required.zip`;
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    message.textContent =
      "ZIP hash matched. Extract both files together and refresh the link.";
  } catch {
    if (!signal.aborted)
      message.textContent =
        "Couldn’t confirm the ZIP. Download stopped. Please retry.";
  } finally {
    if (!signal.aborted) button.disabled = false;
  }
}

async function start() {
  const response = await fetch("/demo.json", { redirect: "error" });
  if (!response.ok) throw new Error();
  data = await response.json();
  showConnectorRun();
  showBoxRelease();
  showRecap();
  const resetHistory = setupHistory(data, select, showFields);
  const limit = data.investigations?.ceiling;
  const facts = quoteFacts(data);
  if (limit === "30000") {
    byId("approval-result").textContent = constraint(facts, limit).detail;
  } else {
    byId("approval-result").textContent =
      "Check the agreed limit before sharing.";
  }
  setupInvestigation(data, resetHistory, await mountComparison(data));
  mountLost(data);
  for (const key of keys) {
    if (!data.cases[key]) throw new Error();
    const button = document.createElement("button");
    button.value = key;
    button.textContent = scenarios[key].label;
    button.onclick = () => select(key);
    byId("cases").append(button);
    byId("pick").add(new Option(button.textContent, key));
  }
  byId("pick").onchange = (e) => select(e.target.value);
  for (const button of document.querySelectorAll(".choices button"))
    button.onclick = () => reveal(button.textContent);
  byId("reveal").onclick = () => reveal();
  byId("next").onclick = () => select(keys.find((k) => !seen.has(k)));
  byId("finish").onclick = () => {
    byId("takeaway").focus();
    byId("recap").scrollIntoView({ block: "start" });
  };
  byId("reset").onclick = () => {
    seen.clear();
    resetHistory();
    updateProgress();
    select(keys[0]);
  };
  byId("archive").onclick = saveArchive;
  updateProgress();
  select(keys[0], false);
  byId("loading").hidden = true;
  byId("demo").hidden = false;
  window.addEventListener("hashchange", () => showSection(true));
  showSection(false);
}

function showSection(focus) {
  const links = document.querySelectorAll(".opening nav a");
  const requested = location.hash === "#recipient" ? "#box" : location.hash;
  const current =
    [...links].find((link) => link.hash === requested) ?? links[0];
  const matched = requested === "#matched";
  const lost = requested === "#lost";
  byId("lost").hidden = !lost;
  byId("matched").hidden = !matched;
  for (const link of links) {
    const panel = byId(link.hash.slice(1));
    panel.hidden = link !== current || matched || lost;
    if (link !== current) link.removeAttribute("aria-current");
    else link.setAttribute("aria-current", "location");
  }
  byId("demo-title").textContent =
    {
      "#budget": "Can finance trust this $85,000 budget?",
      "#history": "Which quote is current?",
      "#box": "How Box was used",
      "#cases-start": "What will the client see?",
      "#lost": "Can you recover the missing rate?",
      "#matched": "What if the figures agree?",
    }[matched || lost ? requested : current.hash] ||
    "Would you send this $20,000 quote?";
  byId("review-sample").textContent =
    matched || current.hash === "#budget"
      ? "Review the rate 4 quote"
      : "Review the sample";
  if (matched) loadMatch(data);
  if (current.hash === "#budget") loadBudget();
  if (focus)
    byId(matched || lost ? requested.slice(1) : current.hash.slice(1)).focus({
      preventScroll: true,
    });
  window.scrollTo(0, 0);
}

start().catch(() => {
  byId("loading").textContent =
    "Couldn’t load the recorded checks. Reload this page to try again.";
});
