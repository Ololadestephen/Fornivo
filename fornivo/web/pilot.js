import { mountRecovery } from "./agent/recovery.js";
import { mountQuestions } from "./agent/ask.js";
import { directBox } from "./box-direct.js";
import { boxSave, sha256 } from "./box-save.js";
import { $, esc, icon, main } from "./shared.js";

import { releaseMemory } from "./agent/memory.js";
import { inspectSelection, priorFromFile } from "./agent/controller.js";
import {
  goalPicker,
  nextSteps,
  reviewSteps,
  executeInvestigation,
} from "./agent/workspace.js";
import { reviewAction } from "./agent/assessment.js";
const memory = releaseMemory();
const stage = $("#stage");
let goal = "safe";
let files = [],
  ticket = "",
  busy = false;

function show(step, html) {
  $("#steps").innerHTML = ["Upload", "Review", "Results"]
    .map((name, i) =>
      i === step
        ? `<b aria-current="step">${i + 1}. ${name}</b>`
        : `<span>${i + 1}. ${name}</span>`,
    )
    .join("");
  stage.innerHTML = html;
  if (step !== 0) main.focus({ preventScroll: true });
}

function button(id, label, glyph, cls = "btn primary") {
  return `<button id="${id}" class="${cls}">${glyph ? icon(glyph) : ""}${label}</button>`;
}
const restart = button("restart", "Start over", null, "jump");

async function task(message, fn) {
  if (busy) return;
  busy = true;
  $("#error").textContent = "";
  $("#progress").textContent = message;
  stage.inert = true;
  stage.setAttribute("aria-busy", "true");
  try {
    await fn();
  } catch (error) {
    $("#error").textContent = error.message;
  } finally {
    stage.inert = false;
    stage.removeAttribute("aria-busy");
    busy = false;
    $("#progress").textContent = "";
  }
}

async function send(action, consent = "") {
  const entries = files.map(({ name, size }) => ({ name, size }));
  const response = await fetch("/api/" + action, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Files": encodeURIComponent(JSON.stringify(entries)),
      "X-Ticket": ticket,
      "X-Approve": consent,
    },
    body: new Blob(files),
    credentials: "omit",
    redirect: "error",
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    const reason =
      result.error || "The service is unavailable. Please try again shortly.";
    if (
      action === "review" &&
      /unsupported formula|unsupported arithmetic/i.test(reason)
    ) {
      const stop = reviewAction({ unsupported: true });
      throw new Error(stop.action + ". " + reason + " " + stop.reason);
    }
    if (
      action === "review" &&
      /workbook part|content type|type override|relationship|worksheet or workbook feature|workbook formatting|macro part|default types/i.test(
        reason,
      )
    ) {
      throw new Error(
        "This workbook contains unsupported features. Try a copy with visible numeric cells, simple styles and one relative link. The Judge demo includes compatible examples. No verification attempt was used.",
      );
    }
    throw new Error(reason);
  }
  if (action === "download") return response.blob();
  const data = await response.json();
  ticket = data.ticket || "";
  return data;
}

async function showAvailability() {
  const status = $("#availability");
  if (!status) return;
  try {
    const response = await fetch("/api/availability", {
      redirect: "error",
      cache: "no-store",
      credentials: "omit",
    });
    if (!response.ok) throw new Error();
    const { state, remaining } = await response.json();
    if (!Number.isInteger(remaining) || remaining < 0) throw new Error();
    const notices = {
      open: `${remaining} shared verification attempt${remaining === 1 ? "" : "s"} remaining.`,
      paused: "Verification is paused. Try again shortly.",
      exhausted: "All shared verification attempts have been used.",
      ended: "The live pilot has ended.",
    };
    if (!Object.hasOwn(notices, state)) throw new Error();
    status.textContent = notices[state];
    if (state !== "open") {
      const area = status.closest(".drop");
      area
        .querySelectorAll("button,input")
        .forEach((control) => (control.disabled = true));
      area.ondrop = (event) => event.preventDefault();
      area.ondragover = (event) => event.preventDefault();
      status.append(" Explore the recorded demo instead.");
    }
  } catch {
    status.textContent = "Attempt count unavailable. Review is free.";
  }
}

function mountMemory() {
  const panel = document.createElement("div");
  panel.className = "memory fine";
  panel.innerHTML = `<label><input type="checkbox" id="keep"> Remember future checks on this device</label>
  <p>Keep up to five sets of file fingerprints and dates across visits. Fingerprints alone contain no names or values.</p>
  <label id="extra-history" hidden><input type="checkbox" id="observations"> Also save future cell references, linked values and results on this device for comparison</label>
  <button id="forget" class="jump"></button><p role="status"></p>`;
  stage.append(panel);
  const keep = $("#keep"),
    forget = $("#forget"),
    notice = panel.querySelector("[role=status]");
  function sync() {
    keep.checked = memory.enabled;
    $("#extra-history").hidden = !keep.checked;
    $("#observations").checked = memory.detailed;
    forget.hidden = !memory.size && !keep.checked && !memory.problem;
    forget.textContent =
      keep.checked || memory.problem
        ? "Clear history and turn off memory"
        : "Forget prior checks in this tab";
    notice.textContent = memory.problem;
  }
  $("#observations").onchange = () => {
    memory.setDetailed($("#observations").checked);
    sync();
  };
  keep.onchange = () => {
    memory.setEnabled(keep.checked);
    sync();
  };
  forget.onclick = () => {
    memory.clear();
    sync();
    if (!memory.problem)
      notice.textContent = "Cleared this tab and device history.";
  };
  sync();
}

function upload(target = "") {
  const instruction = reviewAction({ missing: target });
  if (!target) {
    files = [];
    ticket = "";
  }
  show(
    0,
    `<div class="intro"><h1>${target ? instruction.action : "Verify your files"}</h1>
 <p>${target ? `Your report needs <strong>${esc(target)}</strong>. ${instruction.reason}` : "Check linked workbooks or a plain table. Download the ZIP or save to Box. Reviewing files uses no attempts."}</p></div>
 ${target ? "" : goalPicker(goal)}
 <div class="drop"><input id="picker" type="file" hidden ${target ? 'accept=".xlsx"' : 'multiple accept=".xlsx,.zip,.csv,.tsv"'}>
 <div class="actions">${button("choose", target ? "Choose source" : "Choose files")}
 ${target ? "" : button("sample", "Use sample files", null, "btn")}</div>
 <p>${target ? "Or drop the source file here" : "Or drop a linked XLSX pair, a ZIP of the pair, or one CSV or TSV"}</p>
 <p class="fine">Up to 2 MiB per file or 4 MiB per ZIP. Use non-sensitive files only.</p>
 ${target ? "" : '<p class="fine" id="availability" role="status">Checking shared attempts…</p>'}</div>
 ${target ? '<div class="recovery" id="recovery"></div>' + restart : `<div class="links"><a class="jump" id="example" href="/demo">${icon("cell")}Judge demo</a><a class="jump" href="/releases">${icon("receipt")}Check a release</a></div>`}`,
  );
  if (!target) mountMemory();
  else {
    const report = files[0];
    mountRecovery(
      $("#recovery"),
      target,
      async () => memory.sources(await sha256(report)),
      (file, hash, count) =>
        task("Reviewing the selected source…", () =>
          review([report, file], false, { hash, count }),
        ),
      task,
    );
  }
  const picker = $("#picker"),
    drop = $(".drop");
  $("#choose").onclick = () => picker.click();
  if (!target) {
    $("#goal").onchange = (e) => {
      goal = e.target.value;
    };
    $("#sample").onclick = trySample;
    showAvailability();
  }
  picker.onchange = () => choose([...picker.files]);
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add("over");
  };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    choose([...e.dataTransfer.files]);
  };
  function choose(selected) {
    picker.value = "";
    if (selected.length)
      task("Reading your selection…", () =>
        review(target ? [files[0], ...selected] : selected, false),
      );
  }
}

function trySample() {
  return task("Preparing the sample…", async () => {
    const response = await fetch("/example.zip", { redirect: "error" });
    if (!response.ok) throw new Error("The sample is unavailable.");
    await review([new File([await response.blob()], "Sample.zip")], true);
  });
}

function list(summary) {
  return summary.files
    .map(
      (f) =>
        `<div class="fileline">${icon("cell", 24)}<div><strong>${esc(f.name)}</strong><br><small>${f.size.toLocaleString()} bytes, SHA-256 ${esc(f.sha256)}</small></div></div>`,
    )
    .join("");
}
function describeTable(table) {
  return `${table.format} with ${table.rows.toLocaleString()} rows including any header and ${table.columns} columns`;
}
function consent(label) {
  return `<label><input id="approve" type="checkbox"> ${label}</label>`;
}

function findings(summary) {
  if (summary.table)
    return `<p>Fornivo found a ${describeTable(summary.table)}. Each row has the same width.</p>`;
  const [report, source] = summary.files;
  const count = summary.checks.length;
  const links = summary.checks
    .map(
      (c) =>
        `<li><strong>${esc(c.sheet)}!${esc(c.cell)}</strong> uses ${esc(c.source_sheet)}!${esc(c.source_cell)} in the source. Saved value ${esc(c.saved)}.</li>`,
    )
    .join("");
  return `<p><strong>${esc(report.name)}</strong> depends on <strong>${esc(source.name)}</strong>. Keep both files in their original folders.</p>
  <details class="findings"><summary>${count} linked cell${count === 1 ? "" : "s"} found</summary><ul>${links}</ul></details>`;
}

async function review(selected, sample, recovery) {
  if (
    selected.length > 2 ||
    selected.some(
      (f) =>
        !/\.(csv|tsv|xlsx|zip)$/i.test(f.name) ||
        !f.size ||
        f.size > (/\.zip$/i.test(f.name) ? 4 : 2) * 1048576,
    )
  )
    throw new Error("Choose a supported file within the size limits.");
  const previous = files;
  files = selected;
  let response;
  try {
    response = await send("review");
    if (recovery && response.summary?.files[1]?.sha256 !== recovery.hash)
      throw new Error("The selected source changed. Search again.");
  } catch (e) {
    files = previous;
    throw e;
  }
  const { summary, missing } = response;
  if (missing) return upload(missing);
  await presentReview(summary, sample, recovery, memory.prior(summary));
}

async function presentReview(summary, sample, recovery, advice) {
  const selected = files;
  const plan = await inspectSelection(
    goal,
    summary,
    advice,
    selected.length === 1 && /\.zip$/i.test(selected[0].name)
      ? selected[0]
      : null,
  );
  const prior = advice.message;
  show(
    1,
    `<h1>Review ${sample ? "the sample" : "your files"}</h1>
 ${
   prior
     ? `<div class="alert" id="prior"><strong>${esc(advice.action)}.</strong> ${esc(prior)}
 ${advice.kind === "reuse" ? (advice.receipt ? button("prior-receipt", "Save previous receipt", null, "jump") : '<a href="/releases" class="jump" target="_blank" rel="noopener">Check saved ZIP and receipt</a>') : ""}</div>`
     : ""
 }
 ${recovery ? `<p class="fine">Searched locally. Found ${recovery.count} matching file name${recovery.count === 1 ? "" : "s"}. Confirmed the selected source fingerprint.</p>` : ""}
 ${findings(summary)}
 ${nextSteps(plan)}
 ${goal === "current" ? '<input id="previous-file" type="file" accept=".json" hidden><button id="compare-receipt" class="jump">Compare a saved receipt</button><p class="fine">Select a trusted receipt. It stays in this tab and replaces the comparison for this review only.</p>' : ""}
 ${list(summary)}
 <p class="fine" id="fingerprint-status">${prior ? "Fingerprint comparison complete." : "No matching prior check was available in this browser."}</p>
 <p>${summary.table ? "Two workers check the plain table before and after packaging. Data accuracy and formulas are outside this check." : "One Sprite opens the report without its source. A second Sprite opens the packaged files in LibreOffice Calc and refreshes the links."}</p>
 <p class="fine">Running this check uses one shared attempt.</p>
 <label class="fine"><input id="use-ai" type="checkbox">Let NEAR AI prioritize follow-up checks. Sends only the goal and result category, using one of two questions. Optional.</label>
 ${consent("I approve these exact files for verification.")}
 <div class="actions">${button("verify", plan.pause ? "Run a fresh check" : "Investigate for me", "shield")}${restart}</div>`,
  );
  if (goal === "current") {
    const input = $("#previous-file");
    $("#compare-receipt").onclick = () => input.click();
    input.onchange = () => {
      const file = input.files[0];
      input.value = "";
      if (file)
        task("Comparing the receipt locally…", async () => {
          const imported = await priorFromFile(file, summary);
          await presentReview(summary, sample, recovery, imported);
        });
    };
  }
  if ($("#prior-receipt"))
    $("#prior-receipt").onclick = () => saveReceipt(advice.receipt);
  enable("#verify", () =>
    task(
      summary.table
        ? "Checking the original table and its ZIP copy…"
        : "Checking the missing source and replaying the ZIP in Calc. Allow about a minute…",
      async () => {
        if (!$("#approve").checked)
          throw Error("Approve the reviewed files first.");
        const { receipt, delivery, box_ticket, question_ticket, run } =
          await executeInvestigation({
            plan,
            selection: summary,
            advice,
            requested: $("#use-ai").checked,
            phase: $("#phase"),
            verify: () => send("verify", "verify"),
          });
        results(receipt, delivery, box_ticket, question_ticket, advice, run);
        main.scrollIntoView({ block: "start" });
      },
    ),
  );
}
function enable(selector, fn) {
  const btn = $(selector);
  btn.disabled = true;
  $("#approve").onchange = (e) => {
    btn.disabled = !e.target.checked;
    if ($("#to-box")) $("#to-box").disabled = btn.disabled;
  };
  btn.onclick = fn;
}

function cells(summary, result) {
  const initial = result.bundle.initial.cells,
    final = result.bundle.full_update_calculate_all.cells;
  return `<div class="scroll"><table><thead><tr><th>Cell</th><th>Saved</th><th>On open</th><th>After refresh</th></tr></thead><tbody>${summary.checks.map((c, i) => `<tr><td>${esc(c.sheet)}!${esc(c.cell)}</td><td>${esc(c.saved)}</td><td>${esc(initial[i].display)}</td><td>${esc(final[i].display)}</td></tr>`).join("")}</tbody></table></div><p class="fine">${esc(result.engine)}. Results cover these uploaded versions only.</p>`;
}
function observations(s, r, checked, advice, assessment) {
  const history = {
    reuse: "The packaged selection matched prior fingerprints.",
    recheck: "The report matched an earlier check, but its source changed.",
    review: advice.message
      ? "Same filename, different selection."
      : "No matching prior check was available in this browser.",
  };
  const steps = s.table
    ? [
        [
          "First Sprite · Original table",
          describeTable(r.original.table) + ". Every row had the same width.",
        ],
        [
          "Second Sprite · ZIP replay",
          "The second worker confirmed the same file hash, dimensions and row widths. Review data accuracy separately.",
        ],
      ]
    : workbookSteps(s, r, assessment);
  steps.splice(1, 0, ["Compared fingerprints", history[advice.kind]]);
  if (s.table)
    steps.push([
      "Review the data",
      "Structure matched. Confirm the values separately.",
    ]);
  return `<details class="activity" open><summary>What Fornivo checked</summary>
    <p class="fine">Completed ${esc(new Date(checked).toUTCString())} · Uploaded snapshot only</p>
    <ol>${steps.map(([title, text]) => `<li><strong>${title}</strong> ${text}</li>`).join("")}</ol></details>
    ${s.table ? "" : linkedEvidence(s, r)}
    <details class="findings"><summary>File details and ZIP hash</summary>${list(s)}
    <p class="fine">ZIP SHA-256 ${esc(s.archive)}</p></details>`;
}

function linkedEvidence(s, r) {
  const rows = s.checks.map((c, i) => {
    const alone = r.missing.initial.cells[i];
    const refreshed = r.bundle.full_update_calculate_all.cells[i];
    return `<li><b>${esc(c.sheet)}!${esc(c.cell)}</b> displayed ${esc(alone.display)} without the source. With the source, Calc read ${esc(c.source_value)} from ${esc(c.source_sheet)}!${esc(c.source_cell)} and displayed ${esc(refreshed.display)} after refresh.<code>${esc(refreshed.formula)}</code></li>`;
  });
  return `<details class="trace"><summary>How Calc resolved each link</summary><ul>${rows.join("")}</ul></details>`;
}

function workbookSteps(s, r, assessment) {
  const [report, source] = s.files;
  const count = s.checks.length;
  const initial = r.bundle.initial.cells;
  const changes = r.bundle.full_update_calculate_all.cells.filter(
    (cell, i) => cell.display !== initial[i].display,
  ).length;
  return [
    [
      "Found the source",
      `${esc(report.name)} links to ${esc(source.name)} in ${count} cell${count === 1 ? "" : "s"}.`,
    ],
    [
      "First Sprite · Missing source",
      `Without ${esc(source.name)}, ${esc(s.checks[0].sheet)}!${esc(s.checks[0].cell)} still showed ${esc(r.missing.initial.cells[0].display)}. Refresh was blocked.`,
    ],
    [
      "Second Sprite · ZIP replay",
      `Calc refreshed the packaged files in a clean profile. ${changes} of ${count} displayed ${count === 1 ? "value" : "values"} changed.`,
    ],
    [
      assessment.decision,
      assessment.kind === "hold"
        ? "Confirm the source before sharing, then include refresh instructions."
        : "The saved and refreshed values match. Keep both originals together.",
    ],
  ];
}

function save(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

function saveReceipt(receipt) {
  save(
    new Blob([JSON.stringify(receipt, null, 2)], {
      type: "application/json",
    }),
    "Fornivo-receipt.json",
  );
}

function results(receipt, delivery, boxTicket, questionTicket, advice, run) {
  const { selection: s, result: r } = receipt;
  const refresh = r.readiness === "REFRESH REQUIRED";
  const { assessment } = run;
  const prior = advice.message;
  memory.remember(s, receipt);
  show(
    2,
    `<h1>${refresh ? "Refresh required" : s.table ? "Table structure verified" : "Linked values match"}</h1>
 <p class="${refresh ? "alert" : "success"}"><strong>${esc(assessment.action)}.</strong> ${esc(assessment.reason)}</p>
 ${assessment.changes.length > 1 ? `<details class="trace"><summary>${assessment.changes.length} cells need review</summary><ul>${assessment.changes.map((c) => `<li>${esc(c.reason)}</li>`).join("")}</ul></details>` : ""}
 ${s.table ? `<p>${describeTable(s.table)}</p>` : cells(s, r)}${observations(s, r, receipt.checked, advice, assessment)}
 ${reviewSteps(run)}
 <details id="ask"></details>
 ${memory.problem ? `<p class="fine">${esc(memory.problem)}</p>` : ""}
 ${consent("I approve export of the whole original files." + (refresh ? " I understand that recipients must refresh links." : ""))}
 <div class="actions">${button("download", "Download ZIP")}<button type="button" id="to-box" class="btn" disabled>Save to Box</button>${button("receipt", "Save receipt", "receipt", "btn")}${restart}</div>
 <p class="fine">Send the ZIP with its receipt. Recipients can <a class="sample-link" href="/releases" target="_blank" rel="noopener">check the release</a> without using an attempt.</p>`,
  );
  mountQuestions($("#ask"), receipt, assessment, prior, questionTicket, run);
  $("#receipt").onclick = () => saveReceipt(receipt);
  async function approvedZip() {
    if (!$("#approve").checked)
      throw new Error("Approve the whole files first.");
    const blob = await send("download", refresh ? "export-refresh" : "export");
    if ((await sha256(blob)) !== s.archive)
      throw new Error("ZIP mismatch. Start a new review.");
    return blob;
  }
  $("#to-box").onclick = () =>
    boxSave(
      delivery,
      s.archive,
      approvedZip,
      boxTicket ? directBox(boxTicket, refresh) : null,
    );
  enable("#download", () =>
    task("Checking the ZIP against the receipt…", async () => {
      const blob = await approvedZip();
      save(blob, refresh ? "Fornivo-refresh-required.zip" : "Fornivo.zip");
    }),
  );
}
stage.addEventListener("click", (e) => {
  if (e.target.closest("#restart")) {
    $("#error").textContent = "";
    upload();
  }
});
upload();
if (new URLSearchParams(location.search).get("sample") === "1") {
  history.replaceState(null, "", "/workspace");
  trySample();
}
