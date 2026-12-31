const scenarios = {
  rate3: {
    label: "Rate 3",
    title: "The source has changed",
    context:
      "Report.xlsx multiplies a linked rate by 10. It was saved when the rate was 2. The copy of Rates.xlsx in the ZIP now holds 3.",
    decision: "Refresh required",
    note: "Calc opened the report at 20 and read the new rate only after refreshing. Recipients must extract both files together and refresh the link.",
    archive: "/demo/rate3.zip",
  },
  rate4: {
    label: "Rate 4",
    title: "A new version arrives",
    context:
      "The source in Box changed again. The new ZIP contains rate 4 and the exact same report. Does the result from the earlier ZIP still apply?",
    decision: "Refresh required",
    note: "The report still opened at 20. Refreshing loaded rate 4 and produced 40. The earlier check only covers the earlier source version.",
    archive: "/example.zip",
  },
  missing: {
    label: "Missing source",
    title: "Only the report arrives",
    context:
      "The recipient opens Report.xlsx without Inputs/Rates.xlsx. The saved number is still visible. Can Fornivo confirm a refreshed result?",
    decision: "Blocked by a missing file",
    note: "The saved 20 is still visible without the source. Fornivo blocked verification because there was no rate to check. No refreshed value or ZIP was approved.",
  },
  replay: {
    label: "Replay the old ZIP",
    title: "Which version travels?",
    context:
      "Box now holds rate 4. A separate offline worker opened the ZIP preserved when the rate was 3. Which rate does the report actually use?",
    decision: "The old ZIP still needs a refresh",
    note: "Calc used the packaged rate of 3. This archive matches the first ZIP byte for byte. It still reproduces 30, even though the newer source gives 40.",
    archive: "/demo/rate3.zip",
  },
  fresh: {
    label: "Fresh report",
    title: "What if the saved value is current?",
    context:
      "This control uses a separate synthetic report saved with rate 3 and a matching rate of 3 in the linked source.",
    decision: "The values match in Calc",
    note: "The saved, opening and refreshed values all matched. This control shows that a refresh warning depends on the observed values. It covers only these inputs on the tested engine.",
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
    `The original report stayed byte-for-byte identical. It opened at ${rate4.opened} with either source. Only after refreshing did Calc show ${rate3.refreshed} or ${rate4.refreshed}. Extract both files together and refresh trusted links before sharing the figures.`;
  showFields(byId("findings"), [
    ["Rate 3", rate3.refreshed],
    ["Rate 4", rate4.refreshed],
    ["Missing source", missing.refreshed ?? "Blocked"],
    ["Earlier ZIP offline", replay.refreshed],
    ["Separate fresh report", fresh.refreshed],
  ]);
}

function showHistory(after) {
  const { rate3, rate4, replay } = data.cases;
  const source = "Inputs/Rates.xlsx";
  const selected = after ? rate4 : rate3;
  byId("before").setAttribute("aria-pressed", String(!after));
  byId("after").setAttribute("aria-pressed", String(after));
  byId("source-at-check").textContent =
    `Rates.xlsx in Box · Rate ${selected.source} at check time`;
  byId("change-note").textContent = after
    ? `The same report now refreshes to $${rate4.refreshed},000 instead of $${rate3.refreshed},000. The earlier ZIP is outdated for rate ${rate4.source}. It still reproduced ${replay.refreshed} offline because it kept rate ${replay.source}. Its receipt covers that version only.`
    : `The first ZIP contains the rate ${rate3.source} source. It was current then, but recipients still had to refresh to see ${rate3.refreshed}.`;
  byId("inspect-replay").hidden = !after;

  const current = (sample) =>
    sample.files[source] === selected.files[source]
      ? "Current at check"
      : "Outdated";
  const fields = [
    ["Source rate", (sample) => sample.source],
    ["Saved", (sample) => sample.saved],
    ["On open", (sample) => sample.opened],
    ["After refresh", (sample) => sample.refreshed],
    ["Source status", current],
    [
      "Recipient",
      (sample) =>
        sample.status === "REFRESH_REQUIRED" ? "Refresh required" : "Unknown",
    ],
  ];
  const rows = byId("versions");
  rows.replaceChildren();
  for (const [index, [label, value]] of fields.entries()) {
    const row = rows.insertRow();
    const heading = document.createElement("th");
    heading.scope = "row";
    heading.textContent = label;
    row.append(heading);
    row.insertCell().textContent = value(rate3);
    if (after) row.insertCell().textContent = value(rate4);
    else if (index === 0) {
      const pending = row.insertCell();
      pending.rowSpan = fields.length;
      pending.textContent = "Not yet created";
    }
  }
  const hashes = [
    ["Unchanged Report.xlsx", rate3.files["Report.xlsx"]],
    ["Rate 3 source", rate3.files[source]],
    ["Earlier ZIP", rate3.zip],
  ];
  if (after)
    hashes.push(
      ["Rate 4 source", rate4.files[source]],
      ["Later ZIP", rate4.zip],
      ["Earlier ZIP replayed offline", replay.zip],
    );
  showFields(byId("version-hashes"), hashes);
}

function setupHistory() {
  const { rate3, rate4, replay } = data.cases;
  const source = "Inputs/Rates.xlsx";
  if (
    !rate3.files[source] ||
    !rate4.files[source] ||
    rate3.files[source] === rate4.files[source] ||
    rate3.files[source] !== replay.files[source] ||
    rate3.refreshed !== replay.refreshed ||
    rate3.saved !== replay.saved ||
    rate3.opened !== replay.opened ||
    replay.status !== rate3.status ||
    rate3.source !== replay.source ||
    rate3.zip === rate4.zip ||
    data.connector_run.currentness_at_check !== "CURRENT" ||
    rate3.status !== "REFRESH_REQUIRED"
  )
    throw new Error();
  byId("before").onclick = () => showHistory(false);
  byId("after").onclick = () => showHistory(true);
  byId("inspect-replay").onclick = () => select("replay", false);
  showHistory(true);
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
function showConnectorRun() {
  const run = data.connector_run;
  const save = data.box_save;
  const hashes = save.readback_sha256;
  if (
    run.provider !== "Box" ||
    run.rate4_zip !== data.cases.rate4.zip ||
    hashes["Fornivo-refresh-required.zip"] !== run.rate4_zip ||
    !save.originals_unchanged ||
    !save.private_folder
  )
    throw new Error();
  byId("run-date").textContent =
    `Recorded checks · ${run.recorded.slice(0, 10)} UTC`;
  byId("isolated").textContent =
    `${run.workers} independent Sprites used ${run.calc_profiles} Calc profiles with no Box or internet access.`;
  byId("readback").textContent =
    `A later connector run saved the release to Box. All ${Object.keys(hashes).length} files matched byte for byte on download.`;
  showFields(byId("proof"), [
    ["Check date", run.recorded.slice(0, 10) + " UTC"],
    ["Version-pinned Box downloads", run.version_pinned_downloads],
    ["Independent Sprites", run.workers],
    ["Calc profiles", run.calc_profiles],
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
    return `Example quote · ${dollars(opened)} is visible, but the supplier’s rate is missing. Hold the quote.`;
  if (refreshed === opened)
    return `Example quote · ${dollars(opened)} both before and after refresh. Confirm the rate with your supplier.`;
  return `Example quote · ${dollars(opened)} on open, ${dollars(refreshed)} after refresh. A difference of ${dollars(Math.abs(Number(refreshed) - Number(opened)))}.`;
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

function showDirectSave() {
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

  byId("save-date").textContent =
    new Intl.DateTimeFormat("en-GB", {
      dateStyle: "long",
      timeStyle: "medium",
      timeZone: "UTC",
    }).format(new Date(save.recorded)) + " UTC";
  for (const [name, description] of Object.entries(releaseFiles)) {
    const item = document.createElement("details");
    const label = document.createElement("summary");
    const note = document.createElement("p");
    const hash = document.createElement("code");
    label.textContent = name;
    note.textContent = description;
    hash.textContent = "Upload SHA-256 " + payloads[name];
    item.append(label, note, hash);
    byId("saved-files").append(item);
  }
  byId("save-checks").textContent =
    "Box confirmed all three versions, sizes and SHA-1 checksums. Both originals stayed unchanged. Box access was revoked.";
  byId("compare").onclick = compareSample;
}

async function checkedArchive(path, expected, signal) {
  const response = await fetch(path, { signal, redirect: "error" });
  if (!response.ok) throw new Error();
  const blob = await response.blob();
  const bytes = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  const hash = Array.from(new Uint8Array(bytes), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
  if (hash !== expected) throw new Error();
  return blob;
}

async function compareSample() {
  const button = byId("compare");
  const message = byId("match");
  button.disabled = true;
  message.removeAttribute("data-result");
  message.textContent = "Checking the sample in your browser…";
  try {
    await checkedArchive(
      scenarios.rate4.archive,
      data.oauth_save.payload_sha256["Fornivo-refresh-required.zip"],
    );
    const { opened, refreshed } = data.cases.rate4;
    message.dataset.result = "matched";
    message.textContent = `The sample matches the ZIP sent to Box (SHA-256). Refresh required. Calc opened the report at ${opened} and showed ${refreshed} after refresh.`;
    byId("saved-files").firstElementChild.open = true;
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
  showDirectSave();
  showRecap();
  setupHistory();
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
    showHistory(true);
    updateProgress();
    select(keys[0]);
  };
  byId("archive").onclick = saveArchive;
  updateProgress();
  select(keys[0], false);
  byId("loading").hidden = true;
  byId("demo").hidden = false;
  const anchor = location.hash;
  if (["#box", "#history", "#cases-start"].includes(anchor)) {
    await document.fonts.ready;
    if (location.hash === anchor) byId(anchor.slice(1)).scrollIntoView();
  }
}

start().catch(() => {
  byId("loading").textContent =
    "Couldn’t load the recorded checks. Reload this page to try again.";
});
