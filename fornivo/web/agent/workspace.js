import { esc } from "../shared.js";
import { ask } from "./ask.js";
import { goals, investigateReceipt } from "./controller.js";

export function goalPicker(goal) {
  return `<div class="goal"><label for="goal">What should I investigate?</label><select id="goal">${Object.entries(
    goals,
  )
    .map(
      ([key, title]) =>
        `<option value="${key}" ${key === goal ? "selected" : ""}>${title}</option>`,
    )
    .join("")}</select></div>`;
}

const labels = {
  compare_versions: "Compared versions",
  trace_discrepancy: "Traced the source",
  inspect_control: "Reviewed the missing file test",
  check_delivery: "Checked the handoff",
  draft_recipient_note: "Prepared a note",
};
export function nextSteps(plan) {
  return `<div class="plan"><strong>${esc(goals[plan.goal])}</strong>
 ${plan.steps.map((step) => `<p>${esc(step)}</p>`).join("")}
 <p id="phase" role="status">${plan.pause ? "Paused here. No attempt used. A fresh check is optional." : "Waiting for your approval."}</p></div>`;
}
function decision(steps) {
  const drift = steps.some((step) => step.trigger === "drift");
  const risk = steps.some((step) => step.trigger === "risk");
  if (drift && risk)
    return "The source changed. I traced the affected cells, then checked what still appeared without the source.";
  if (risk)
    return "The values differed. I checked what the recipient could still see without the source.";
  if (drift)
    return "The source changed. I traced which linked cells it affected.";
  return "I checked the delivery against the approved files and receipt.";
}

export function reviewSteps(run) {
  const label = run.model
    ? "NEAR AI prioritized the marked steps. All analysis ran locally."
    : run.requested
      ? "AI planning unavailable. Used the local plan."
      : "Local plan";
  return `<div class="plan"><strong>Why I took these steps</strong><p id="decision">${decision(run.steps)}</p><details id="tool-log" ${run.goal === "safe" ? "" : "open"}><summary>${esc(goals[run.goal])} · ${run.steps.length} follow-up steps</summary>
 <p>${label}</p>${run.steps.map((step) => `<p><strong>${labels[step.tool]}${step.selected ? " · AI pick" : step.trigger ? " · Follow-up" : ""}</strong> ${esc(step.detail)}</p>`).join("")}</details></div>`;
}

export async function executeInvestigation({
  plan,
  advice,
  selection,
  verify,
  requested,
  phase,
}) {
  phase.textContent = selection.table
    ? "Checking the table and its packaged bytes…"
    : "Running the missing source and packaged workbook checks…";
  let checked = false;
  try {
    const response = await verify();
    checked = true;
    const { receipt, delivery, question_ticket } = response;
    let proposed;
    if (requested && question_ticket) {
      phase.textContent =
        "Checks complete. Asking NEAR AI to prioritize local actions…";
      try {
        proposed = (await ask(question_ticket, "@plan/" + plan.goal)).tools;
      } catch {
        proposed = [];
      }
    }
    phase.textContent = "Checking the receipt and preparing the review…";
    const run = investigateReceipt({
      goal: plan.goal,
      selection,
      receipt,
      delivery,
      advice,
      proposed,
    });
    return { ...response, run: { ...run, goal: plan.goal, requested } };
  } catch (err) {
    phase.textContent = checked
      ? "The result could not be reconciled. Export blocked. Start a new review."
      : "Verification stopped. Check the error below. No automatic retry.";
    throw err;
  }
}

export function mountMemory(stage, memory) {
  const $ = (selector) => stage.querySelector(selector);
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

export function linkedEvidence(s, r) {
  const rows = s.checks.map((c, i) => {
    const alone = r.missing.initial.cells[i];
    const refreshed = r.bundle.full_update_calculate_all.cells[i];
    return `<li><b>${esc(c.sheet)}!${esc(c.cell)}</b> displayed ${esc(alone.display)} without the source. With the source, Calc read ${esc(c.source_value)} from ${esc(c.source_sheet)}!${esc(c.source_cell)} and displayed ${esc(refreshed.display)} after refresh.<code>${esc(refreshed.formula)}</code></li>`;
  });
  return `<details class="trace"><summary>How Calc resolved each link</summary><ul>${rows.join("")}</ul></details>`;
}

export function workbookSteps(s, r, assessment) {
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
