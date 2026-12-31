import { checkPair } from "../receipt.js";
import { releaseAction } from "./assessment.js";
import { explain } from "./ask.js";
import { checkHistory } from "./history.js";

// Only the synthetic quote uses thousands of dollars. Never infer currency
// or a contract price from a visitor's workbook.
function dollars(units) {
  return "$" + (Number(units) * 1000).toLocaleString("en-US");
}

export function investigate(data) {
  checkHistory(data);
  const { rate3: earlier, rate4: latest, missing, replay } = data.cases;
  const report = "Report.xlsx";
  const dependency = "Inputs/Rates.xlsx";
  if (
    data.formula !== "='Inputs/Rates.xlsx'#$Sheet1.A1*10" ||
    data.cell !== "Sheet1!A1" ||
    !/^[a-f0-9]{64}$/.test(latest.files[report]) ||
    [earlier, latest].some(
      (sample) => !/^[a-f0-9]{64}$/.test(sample.files[dependency]),
    ) ||
    missing.files[report] !== latest.files[report] ||
    Object.hasOwn(missing.files, dependency) ||
    missing.status !== "BLOCKED_MISSING_SOURCE" ||
    missing.refreshed !== null ||
    [earlier, latest, missing, replay].some(
      (sample) => sample.saved !== 20 || sample.opened !== "20",
    ) ||
    data.connector_run.recipient !== "REFRESH REQUIRED" ||
    data.connector_run.rate4_zip !== latest.zip
  )
    throw new Error("Inconsistent quote evidence");

  const open = dollars(latest.opened);
  const updated = dollars(latest.refreshed);
  const old = dollars(replay.refreshed);
  const gap = dollars(latest.refreshed - latest.opened);
  const increase = dollars(latest.refreshed - earlier.refreshed);
  return {
    open,
    updated,
    old,
    gap,
    increase,
    ...releaseAction(
      data.connector_run.recipient,
      latest.opened === latest.refreshed ? [] : [data.cell],
      "quote",
    ),
    reason: `The client sees ${open} on open. Refreshing in LibreOffice Calc gives ${updated}, a ${gap} difference.`,
    dependency: `${report} still stores the original ${dollars(latest.saved / 10)} rate. ${dependency} held ${dollars(earlier.source)} at the first check and ${dollars(latest.source)} at the second.`,
    versions: `The earlier ZIP still gives ${old} offline. Its receipt covers the previous rate. The new total is ${increase} higher.`,
    missing: `Without the rates file, ${data.cell} still showed ${open}. Calc could not refresh it.`,
    handoff: `Please extract both workbooks together and keep the Inputs folder in place. Refresh trusted links in LibreOffice Calc before relying on the total. Expect ${updated} after refresh. If you still see ${open}, pause and check with me.`,
  };
}

// A successful synthetic NEAR request selected the topics. The workbook
// observations and the text of the answer stay in the browser.
export function replayQuestion(record, result) {
  if (
    record?.category !== "refresh" ||
    record.question !==
      "What should the recipient do before using the figures?" ||
    !Array.isArray(record.topics) ||
    record.topics.length !== 3 ||
    record.topics[0] !== "recipient" ||
    record.topics[1] !== "versions" ||
    record.topics[2] !== "privacy"
  )
    return null;

  const answers = {
    recipient: result.handoff,
    versions:
      "Use the revised ZIP. The earlier one recalculates to " +
      result.old +
      ".",
    privacy:
      "Share both files only with someone allowed to see the full workbooks.",
  };
  return {
    question: record.question,
    topics: record.topics.map((topic) => ({
      label: {
        recipient: "Client note",
        versions: "Which ZIP?",
        privacy: "Who can see it?",
      }[topic],
      text: explain([topic], answers),
    })),
  };
}

const byId = (id) => document.getElementById(id);
function setupReplay(answer) {
  const recording = byId("ask-recording");
  if (!answer) return;
  byId("question-text").textContent = answer.question;
  const buttons = answer.topics.map(({ label }, index) => {
    const button = document.createElement("button");
    button.textContent = label;
    button.onclick = () => chooseTopic(index);
    return button;
  });
  function chooseTopic(index) {
    buttons.forEach((button, i) =>
      button.setAttribute("aria-pressed", String(i === index)),
    );
    byId("client-note").textContent = answer.topics[index].text;
  }
  byId("responses").replaceChildren(...buttons);
  recording.hidden = false;
  chooseTopic(0);
  return () => {
    recording.open = false;
    chooseTopic(0);
  };
}

export function setupInvestigation(data, resetHistory) {
  const result = investigate(data);
  byId("opening-price").textContent = result.open;
  byId("quote-cell").textContent = data.cell;
  byId("verdict-title").textContent = result.decision;
  byId("reason").textContent = result.reason;
  byId("dependency").textContent = result.dependency;
  byId("prior-version").textContent = result.versions;
  byId("missing-file").textContent = result.missing;

  const resetReplay = setupReplay(
    replayQuestion(data.recorded_question, result),
  );

  function showVerdict(visible) {
    resetReplay?.();
    byId("brief").hidden = visible;
    byId("verdict").hidden = !visible;
    byId(visible ? "verdict-title" : "investigate").focus({
      preventScroll: true,
    });
    window.scrollTo(0, 0);
  }
  byId("investigate").onclick = () => showVerdict(true);
  byId("again").onclick = () => {
    resetHistory();
    showVerdict(false);
  };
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

async function getSample(path) {
  const response = await fetch(path, {
    redirect: "error",
    credentials: "omit",
  });
  if (!response.ok) throw new Error();
  return response.blob();
}

export async function loadMatch(data) {
  const message = byId("pair-status");
  if (message.hidden || message.hasAttribute("aria-busy")) return;
  message.setAttribute("aria-busy", "true");
  try {
    const [zip, doc] = await Promise.all([
      getSample("/demo/matched.zip"),
      getSample("/matched.json"),
    ]);
    const receipt = await checkPair(zip, doc);
    const outcome = matchingDecision(data, receipt);
    byId("pair-title").textContent = outcome.decision;
    for (const key of ["saved", "open", "refresh"])
      byId("pair-" + key).textContent = dollars(receipt.cells[0][key]);
    byId("pair-engine").textContent =
      "Local receipt · " +
      receipt.engine.split(" ").slice(0, 2).join(" ") +
      " · " +
      receipt.checked.slice(0, 10) +
      " UTC";
    byId("pair-zip").href = URL.createObjectURL(zip);
    byId("pair-receipt").href = URL.createObjectURL(doc);
    byId("pair-body").hidden = false;
    message.hidden = true;
  } catch {
    message.textContent =
      "Couldn’t confirm this pair. Reload the page to try again.";
  } finally {
    message.removeAttribute("aria-busy");
  }
}
