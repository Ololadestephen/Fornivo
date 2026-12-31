import { quoteFacts } from "./quote-facts.js";
import { inquire } from "./probes.js";

// Replay the exact sequence only while each local finding still agrees with
// the next model input. Never silently substitute a different release.
export async function recordedInquiry(data, record, scenario = "increase") {
  const f = quoteFacts(data);
  const pin = data.investigations;
  if (
    pin.current !== data.cases.rate4.zip ||
    pin.previous !== data.cases.rate3.zip ||
    pin.ceiling !== "30000" ||
    !Array.isArray(record.turns) ||
    record.turns.length !== 3
  )
    throw Error("Unrecognized investigation");
  const facts = scenarioFacts(f, scenario);
  const result = await inquire(
    facts,
    pin.ceiling,
    record.goal,
    async (frame) => {
      const turn = record.turns[frame.observations.length];
      if (JSON.stringify(frame.observations) !== JSON.stringify(turn.seen))
        throw Error("Observation mismatch");
      return { action: turn.action };
    },
  );
  const expected = scenario === "unchanged" ? "within" : "over";
  if (result.steps.length !== 2 || result.bound.outcome !== expected)
    throw Error("Incomplete recording");
  return result;
}

// The control reuses the original ZIP and its independent offline replay.
// The last run withholds both historical evidence and a numeric cache.
function scenarioFacts(f, scenario) {
  if (scenario === "increase") return f;
  if (scenario === "unknown") return { ...f, prior: null };
  if (scenario !== "unchanged") throw Error("Unknown recording");
  return {
    ...f,
    source: f.prior.source,
    refreshed: f.prior.refresh,
    value: f.prior.refresh,
  };
}

export async function evidenceInquiry(data, scenario) {
  const evidence = data.investigations.evidence;
  return recordedInquiry(
    data,
    { goal: evidence.goal, turns: evidence[scenario] },
    scenario,
  );
}

function evidenceSummary(key, result) {
  if (key === "increase" && result.action === "supplier")
    return "The higher rate explains the increase. The quote exceeds the $30,000 ceiling by $10,000.";
  if (key === "unchanged" && result.action === "stop")
    return "The same ZIP reproduced $30,000 offline. Only a pause was allowed. The newer quote stays on hold.";
  if (key === "unknown" && result.action === "recipient")
    return "NEAR addressed delivery. The rate increase remains unproven. Fornivo asks for the earlier ZIP and trusted receipt.";
  throw Error("Unexpected decision");
}

export async function mountComparison(data) {
  const byId = (id) => document.getElementById(id);
  const local = byId("standard-trace"),
    replay = byId("planner-replay"),
    toggle = byId("compare-mode");
  const select = byId("concern");
  byId("jump-to-plans").onclick = () => {
    const title = byId("comparison-title");
    title.focus({ preventScroll: true });
    title.scrollIntoView({ block: "start" });
  };
  const evidence = byId("evidence-case");
  const scenarios = new Map();
  let recordings;
  try {
    for (const option of evidence.options) {
      const key = option.value;
      const result = await evidenceInquiry(data, key);
      scenarios.set(key, { ...result, summary: evidenceSummary(key, result) });
    }
    const cases = data.investigations.cases;
    if (cases.length !== 2) throw Error();
    recordings = await Promise.all(
      cases.map((record) => recordedInquiry(data, record)),
    );
    if (
      recordings[0].action !== "supplier" ||
      recordings[1].action !== "recipient"
    )
      throw Error();
  } catch {
    byId("jump-to-plans").hidden = toggle.hidden = replay.hidden = true;
    local.hidden = false;
    byId("comparison-status").textContent =
      "Recording unavailable. Showing the local checks.";
    return () => {};
  }
  const buttons = [
    byId("standard-mode"),
    byId("near-mode"),
    byId("evidence-mode"),
  ];
  function draw(mode) {
    const ai = mode !== 0;
    const sameGoal = mode === 2;
    buttons.forEach((b, i) =>
      b.setAttribute("aria-pressed", String(i === mode)),
    );
    local.hidden = ai;
    replay.hidden = !ai;
    byId("comparison-status").textContent = ai
      ? sameGoal
        ? "Recorded NEAR AI choices · One supplier question"
        : "Recorded NEAR AI choices · Same quote and limit"
      : "Local checks · No model calls";
    if (!ai) return;
    const index = select.selectedIndex;
    byId("goal-control").hidden = sameGoal;
    byId("evidence-control").hidden = !sameGoal;
    const result = sameGoal ? scenarios.get(evidence.value) : recordings[index];
    const explanation = byId("evidence-result");
    explanation.hidden = !sameGoal;
    if (sameGoal) explanation.textContent = result.summary;
    byId("draft-origin").hidden = result.action === "stop";
    byId("goal-text").textContent = sameGoal
      ? data.investigations.evidence.goal
      : data.investigations.cases[index].goal;
    byId("adaptive-steps").replaceChildren(
      ...result.steps.map((step) => {
        const li = document.createElement("li");
        const title = document.createElement("strong");
        title.textContent = step.question;
        const detail = document.createElement("p");
        detail.textContent = step.detail;
        li.append(title, detail);
        return li;
      }),
    );
    byId("next-move").textContent = result.title;
    byId("prepared-message").textContent = result.note;
    byId("prepared-message").parentElement.open = false;
  }
  buttons.forEach((b, i) => (b.onclick = () => draw(i)));
  select.onchange = () => draw(1);
  evidence.onchange = () => draw(2);
  return () => {
    select.selectedIndex = 0;
    evidence.selectedIndex = 0;
    draw(1);
  };
}
