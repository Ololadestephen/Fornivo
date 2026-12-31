import { checkArchive, readReceipt, sha256 } from "../receipt.js";
import { assess, sameSelection, reviewAction } from "./assessment.js";
import { compareInputs } from "./journal.js";
import { explanations } from "./ask.js";

export const goals = Object.freeze({
  safe: "Check whether I can send this",
  explain: "Find out why the numbers changed",
  current: "Check an earlier release",
  handoff: "Prepare a client handoff",
});

// A visitor can bring a trusted receipt instead of opting into device history.
// It is read locally and can never substitute for a service-issued ticket.
export async function priorFromFile(file, current) {
  if (!file || !file.size || file.size > 524288)
    throw Error("Choose a receipt up to 512 KiB.");
  const baseline = readReceipt(await file.text());
  const hashes = baseline.table
    ? [baseline.table.sha256]
    : [baseline.report, baseline.source];
  const pin = {
    files: hashes.map((sha256) => ({ sha256 })),
    archive: baseline.archive,
    table: !!baseline.table,
  };
  const advice = reviewAction({ previous: pin, current });
  if (advice.kind === "review")
    throw Error(
      "This receipt belongs to another selection. Choose one for this report or compare complete releases.",
    );
  return {
    ...advice,
    baseline,
    pin,
    message: `Imported receipt · ${baseline.checked.slice(0, 10)} · ${baseline.status}. ${advice.reason}`,
  };
}

export async function inspectSelection(goal, s, advice, zip) {
  if (!Object.hasOwn(goals, goal)) throw Error("Choose an investigation goal.");
  const status = advice.kind;
  const changes = compareInputs(s, advice.baseline);
  const steps = [];
  if (status === "reuse") {
    if (zip) {
      const pins = advice.pin;
      if ((await sha256(zip)) !== pins.archive) {
        const reason =
          "The files match, but this ZIP has different bytes. The earlier receipt covers only the original ZIP.";
        return {
          goal,
          changes,
          pause: true,
          advice: {
            kind: "repacked",
            action: "Different ZIP",
            reason,
            message: reason,
          },
          steps: [
            "Use the original ZIP with its receipt, or approve a fresh check of the files in a new package.",
          ],
        };
      }
      await checkArchive(zip, {
        archive: pins.archive,
        report: pins.files[0].sha256,
        source: pins.files[1]?.sha256,
        table: s.table,
      });
      steps.push(
        "Checked the original ZIP and every member against prior fingerprints.",
      );
      advice = { ...advice, action: "Exact ZIP match" };
    } else
      steps.push(
        "Compared the packaged selection with the previous fingerprints.",
      );
    if (advice.baseline)
      steps.push("Historical result only · " + advice.baseline.status + ".");
    steps.push(
      "No recalculation needed to compare these bytes. A match cannot establish whether a newer source exists.",
    );
  } else if (status === "recheck") {
    steps.push(
      "Earlier release outdated for this selection. The report matches but its source changed.",
    );
    if (changes.length) steps.push(...changes.map((c) => c.detail));
    else if (advice.baseline?.cells?.every((c) => c.source !== null))
      steps.push(
        "The recorded linked input values are unchanged. The source bytes still require a new check.",
      );
  } else if (goal === "current") {
    steps.push(
      "No comparable prior check. Use a trusted ZIP and receipt to inspect an older release, or establish a baseline here.",
    );
  }
  const pause = status === "reuse" || goal === "current";
  if (!pause)
    steps.push(
      s.table
        ? "Check table width and byte integrity."
        : goal === "explain"
          ? "Trace affected inputs and compare opening and refreshed values."
          : goal === "handoff"
            ? "Check both deliveries, validate the receipt and draft instructions."
            : "Check the missing source, then replay the package and investigate discrepancies.",
    );
  return { goal, steps, pause, changes, advice };
}

const toolNames = [
  "compare_versions",
  "trace_discrepancy",
  "inspect_control",
  "check_delivery",
  "draft_recipient_note",
];
function allowed(tools, table) {
  return (
    Array.isArray(tools) &&
    tools.length > 0 &&
    tools.length <= 3 &&
    new Set(tools).size === tools.length &&
    tools.every(
      (t) =>
        toolNames.includes(t) &&
        (!table || !["inspect_control", "trace_discrepancy"].includes(t)),
    ) &&
    !tools.slice(0, -1).includes("draft_recipient_note")
  );
}

// The policy reacts to observations. Model priorities never remove mandatory
// checks or gain a reference to network, approval or export functions.
export function runTools({ goal, table, hold, history, proposed }, tools) {
  if (!Object.hasOwn(goals, goal)) throw Error("Unknown goal.");
  const model = allowed(proposed, table);
  const queue = model ? [...proposed] : [];
  if (history || goal === "current") queue.push("compare_versions");
  if (!table && (goal === "explain" || hold)) queue.push("trace_discrepancy");
  if (!table && goal === "safe") queue.push("inspect_control");
  queue.push("check_delivery");
  if (goal === "handoff" || goal === "safe") queue.push("draft_recipient_note");
  const steps = [],
    done = new Set(),
    triggers = new Map();
  function followUp(tool, reason) {
    if (done.has(tool)) return;
    triggers.set(tool, reason);
    queue.unshift(tool);
  }
  while (queue.length) {
    const tool = queue.shift();
    if (done.has(tool)) continue;
    if (tool === "draft_recipient_note" && !done.has("check_delivery")) {
      queue.unshift("check_delivery", tool);
      continue;
    }
    done.add(tool);
    const observation = tools[tool]();
    steps.push({
      tool,
      detail: observation.detail,
      trigger: triggers.get(tool),
      selected: model && proposed.includes(tool),
    });
    if (observation.drift && !table) followUp("trace_discrepancy", "drift");
    if (observation.risk && !table) followUp("inspect_control", "risk");
  }
  return { steps, model };
}

function confirmDelivery(s, receipt, delivery) {
  const original = readReceipt(JSON.stringify(receipt));
  const outgoing = readReceipt(delivery.receipt);
  if (
    !sameSelection(s, receipt.selection) ||
    delivery.archive !== s.archive ||
    ["archive", "status", "checked", "report", "source", "engine"].some(
      (k) => original[k] !== outgoing[k],
    ) ||
    JSON.stringify(original.table) !== JSON.stringify(outgoing.table) ||
    original.cells?.length !== outgoing.cells?.length ||
    original.cells?.some((c, i) =>
      ["name", "saved", "open", "refresh"].some(
        (k) => c[k] !== outgoing.cells[i][k],
      ),
    )
  )
    throw Error(
      "The delivery does not match the approved observations. Start over.",
    );
}

export function investigateReceipt({
  goal,
  selection,
  receipt,
  delivery,
  advice,
  proposed,
}) {
  const assessment = assess(receipt);
  const { result: r } = receipt;
  const answers = explanations(receipt, assessment, advice.message);
  const hold = assessment.kind === "hold";
  let draft;
  const plan = runTools(
    {
      goal,
      table: !!selection.table,
      hold,
      history: advice.kind === "recheck",
      proposed,
    },
    {
      compare_versions() {
        const delta = compareInputs(selection, advice.baseline, receipt);
        return {
          drift: delta.length > 0,
          detail: delta.length
            ? delta.map((c) => c.detail).join(" ")
            : advice.message ||
              "No comparable history. This check establishes a baseline for this tab.",
        };
      },
      trace_discrepancy() {
        return { risk: hold, detail: answers.next };
      },
      inspect_control() {
        const i = assessment.changes[0]?.index ?? 0;
        const alone = r.missing.initial.cells[i];
        const c = selection.checks[i];
        return {
          detail: `Without its source, ${c.sheet}!${c.cell} still showed ${alone.display}. Refresh was blocked.`,
        };
      },
      check_delivery() {
        confirmDelivery(selection, receipt, delivery);
        return {
          detail:
            "The recipient receipt agrees with this check and the approved file hashes.",
        };
      },
      draft_recipient_note() {
        draft = answers.draft;
        return { detail: "Draft ready for review. Nothing sent." };
      },
    },
  );
  return { ...plan, assessment, draft };
}
