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
  let recordings;
  try {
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
  const buttons = [byId("standard-mode"), byId("near-mode")];
  function draw(ai) {
    buttons.forEach((b, i) =>
      b.setAttribute("aria-pressed", String(i === Number(ai))),
    );
    local.hidden = ai;
    replay.hidden = !ai;
    byId("comparison-status").textContent = ai
      ? "Recorded NEAR AI choices · Same quote and limit"
      : "Local checks · No model calls";
    if (!ai) return;
    const index = select.selectedIndex;
    const result = recordings[index];
    byId("goal-text").textContent = data.investigations.cases[index].goal;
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
  buttons.forEach((b, i) => (b.onclick = () => draw(i === 1)));
  select.onchange = () => draw(true);
  return () => {
    select.selectedIndex = 0;
    draw(true);
  };
}
