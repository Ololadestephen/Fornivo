import { releaseAction } from "./assessment.js";
import { checkArchive } from "../receipt.js";
import { checkHistory } from "./history.js";
import { runTools } from "./controller.js";

const report = "Report.xlsx",
  source = "Inputs/Rates.xlsx";
async function inspectCandidate(data, rate, signal) {
  const entry = data.cases["rate" + rate];
  const response = await fetch(
    rate === 3 ? "/demo/rate3.zip" : "/example.zip",
    { redirect: "error", credentials: "omit", signal },
  );
  if (!response.ok) throw Error("Missing archive");
  const verified = await checkArchive(await response.blob(), {
    archive: entry.zip,
    report: entry.files[report],
    source: entry.files[source],
  });
  if (
    verified.files[0].name !== report ||
    verified.files[1].name !== source ||
    verified.report !== data.cases.missing.files[report]
  )
    throw Error("Wrong report");
  return { pin: verified.source, rate, entry };
}

export async function recoverRecorded(data, signal) {
  checkHistory(data);
  if (
    data.cases.missing.status !== "BLOCKED_MISSING_SOURCE" ||
    data.cases.missing.refreshed !== null
  )
    throw Error("Unsupported control");
  return Promise.all(
    [3, 4].map((rate) => inspectCandidate(data, rate, signal)),
  );
}

export function mountLost(data) {
  const output = document.getElementById("options");
  const status = document.getElementById("search-status");
  const choose = document.getElementById("recover-demo");
  const decision = document.getElementById("selection-result");
  const heading = document.getElementById("selection-title");
  choose.onclick = async () => {
    choose.disabled = true;
    status.textContent =
      "Comparing the report and source hashes in both sample ZIPs…";
    decision.hidden = true;
    output.replaceChildren();
    try {
      const rows = await recoverRecorded(data, AbortSignal.timeout(15000));
      status.textContent =
        "Same report, two different sources. Which rate did the client agree to?";
      heading.textContent = "Choose the agreed rate";
      for (const { pin, entry, rate } of rows) {
        const button = document.createElement("button");
        button.className = "source-choice";
        button.setAttribute("aria-pressed", "false");
        const title = document.createElement("strong");
        title.textContent = "$" + rate + ",000 per day";
        const code = document.createElement("small");
        code.textContent =
          (rate === 3 ? "Earlier ZIP" : "Later ZIP") +
          " · SHA-256 " +
          pin.slice(0, 12);
        button.append(title, code);
        button.onclick = () => {
          for (const row of output.children)
            row.setAttribute("aria-pressed", String(row === button));
          decision.hidden = false;
          decision.textContent = `Hold the quote. With your selected source, the recorded calculation opens at $${entry.opened},000 and refreshes to $${entry.refreshed},000. ${rate === 3 ? "The earlier ZIP reproduces that rate offline. It predates the supplier’s change." : "The older receipt cannot cover this source."} Confirm the rate before sending.`;
        };
        output.append(button);
      }
      choose.hidden = true;
    } catch {
      status.textContent =
        "Could not verify both packages. No source selected. Try again.";
      choose.disabled = false;
    }
  };
}

// Reuse the workspace policy with recorded tools only. A pin match here
// establishes consistency of the recording, not a new run on Fly.
export function quoteSteps(data, result) {
  const { rate3, rate4, missing } = data.cases;
  const plan = data.recorded_plan;
  const recorded =
    plan?.goal === "safe" &&
    plan.category === "refresh" &&
    result.kind === "hold" &&
    Array.isArray(plan.tools) &&
    plan.tools.length === 3 &&
    plan.tools[0] === "compare_versions" &&
    plan.tools[1] === "check_delivery" &&
    plan.tools[2] === "draft_recipient_note";
  return runTools(
    {
      goal: "safe",
      hold: result.kind === "hold",
      history: true,
      proposed: recorded ? plan.tools : undefined,
    },
    {
      compare_versions() {
        checkHistory(data);
        return {
          drift: rate3.files[source] !== rate4.files[source],
          detail: result.versions,
        };
      },
      trace_discrepancy() {
        return {
          risk: rate4.opened !== rate4.refreshed,
          detail: result.dependency,
        };
      },
      inspect_control() {
        if (
          missing.files[report] !== rate4.files[report] ||
          missing.status !== "BLOCKED_MISSING_SOURCE"
        )
          throw Error("Wrong control");
        return { detail: result.missing };
      },
      check_delivery() {
        if (data.connector_run.rate4_zip !== rate4.zip)
          throw Error("Wrong package");
        return { detail: "Checked the recorded package fingerprint." };
      },
      draft_recipient_note() {
        return { detail: result.handoff };
      },
    },
  ).steps;
}

export function matchingNote(receipt) {
  const note = runTools(
    { goal: "handoff", table: false, hold: false, history: false },
    {
      check_delivery() {
        if (
          receipt.status !== "VERIFIED ON TESTED ENGINE" ||
          receipt.files.length !== 2
        )
          throw Error("Invalid release");
        return { detail: "Checked both members." };
      },
      draft_recipient_note() {
        return {
          detail: `Please extract both workbooks together before opening the report. In Calc the quote stayed at $${receipt.cells[0].refresh},000 after refresh. Compare the ZIP with its receipt before using it.`,
        };
      },
    },
  );
  return note.steps.at(-1).detail;
}

export function matchingDecision(data, receipt) {
  const { fresh, rate3 } = data.cases;
  const cell = receipt.cells?.[0];
  if (
    fresh.status !== "FRESH_CONTROL" ||
    fresh.source !== 3 ||
    receipt.status !== "VERIFIED ON TESTED ENGINE" ||
    receipt.report !== fresh.files["Report.xlsx"] ||
    receipt.report === rate3.files["Report.xlsx"] ||
    receipt.source !== fresh.files["Inputs/Rates.xlsx"] ||
    receipt.source !== rate3.files["Inputs/Rates.xlsx"] ||
    receipt.cells?.length !== 1 ||
    cell.name !== data.cell ||
    fresh.saved !== 30 ||
    fresh.opened !== "30" ||
    fresh.refreshed !== "30" ||
    cell.saved !== String(fresh.saved) ||
    cell.open !== fresh.opened ||
    cell.refresh !== fresh.refreshed
  )
    throw new Error("Mismatched quote evidence");
  return releaseAction(receipt.status, []);
}
