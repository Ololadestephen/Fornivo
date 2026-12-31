// The controller exposes categories to the model. Numbers and labels stay here.
export function workbookFacts(receipt, baseline, index, count) {
  const { selection: s, result: r } = receipt;
  const c = s.checks[index];
  const name = c.sheet + "!" + c.cell;
  const old =
    baseline?.report === s.files[0].sha256 &&
    baseline.source !== s.files[1].sha256
      ? baseline.cells?.find((row) => row.name === name)
      : null;
  const first = r.bundle.initial.cells[index],
    last = r.bundle.full_update_calculate_all.cells[index];
  return {
    name,
    input: c.source_sheet + "!" + c.source_cell,
    source: c.source_value,
    cached: first.linked,
    open: first.display,
    refreshed: last.display,
    value: String(last.value),
    alone: r.missing.initial.cells[index].display,
    count,
    prior: old || null,
    format: String,
  };
}

// Compare plain decimal amounts in workbook units without binary subtraction.
function decimal(value) {
  const match = /^(-?)(0|[1-9]\d{0,14})(?:\.(\d{1,12}))?$/.exec(String(value));
  if (!match) return null;
  return BigInt(match[1] + match[2] + (match[3] || "").padEnd(12, "0"));
}
function amount(n) {
  const digits = n.toString().padStart(13, "0");
  return (digits.slice(0, -12) + "." + digits.slice(-12)).replace(/\.?0+$/, "");
}
export function constraint(f, limit) {
  if (limit === "") return null;
  const target = decimal(limit),
    actual = decimal(f.value);
  if (target === null)
    throw Error(
      "Enter a plain decimal ceiling in the same units as the selected cell.",
    );
  if (actual === null)
    return {
      outcome: "unknown",
      detail: "Cannot compare this precision. Hold for manual review.",
    };
  const over = actual > target;
  return {
    outcome: over ? "over" : "within",
    detail:
      f.name +
      " refreshed to " +
      f.format(f.value) +
      (over
        ? ", exceeding the ceiling of " +
          f.format(limit) +
          " by " +
          f.format(amount(actual - target)) +
          ". Hold for approval."
        : ", within the ceiling of " +
          f.format(limit) +
          ". Check the recipient warning separately."),
  };
}
export const probes = {
  versions(f) {
    const previous = decimal(f.prior.refresh),
      current = decimal(f.refreshed);
    const outcome =
      previous === null || current === null
        ? "unknown"
        : previous < current
          ? "up"
          : previous > current
            ? "down"
            : "same";
    return [
      "Could the old display alone explain the difference?",
      outcome,
      "The same report refreshed to " +
        f.format(f.prior.refresh) +
        " with the earlier source and " +
        f.format(f.refreshed) +
        " with this one. " +
        (outcome === "unknown"
          ? "Check display formatting manually."
          : outcome === "same"
            ? "The displayed totals agree."
            : "The refreshed totals differ too."),
    ];
  },
  source(f) {
    const old = f.prior ? f.prior.source : f.cached;
    const a = decimal(old),
      b = decimal(f.source);
    if (a === null || b === null)
      return [
        "Did the linked input change?",
        "unknown",
        "No comparable numeric input. Request a source record.",
      ];
    return [
      "Did the linked input change?",
      a === b ? "same" : "changed",
      f.input +
        " was " +
        f.format(old) +
        (f.prior ? " in the earlier source" : " in the opening cache") +
        " and is " +
        f.format(f.source) +
        " in this source. It feeds " +
        f.name +
        ".",
    ];
  },
  missing(f) {
    return [
      "Could the recipient see a different figure without the source?",
      f.alone === f.refreshed ? "same" : "stale",
      "The report alone showed " +
        f.format(f.alone) +
        ". Refresh was blocked. The package refreshed to " +
        f.format(f.refreshed) +
        ".",
    ];
  },
  impact(f) {
    return [
      "How widespread is the discrepancy?",
      f.count > 1 ? "multiple" : f.count ? "single" : "none",
      f.count +
        " linked " +
        (f.count === 1 ? "output needs" : "outputs need") +
        " review across this report.",
    ];
  },
  ceiling(f, bound) {
    return [
      "Is the refreshed value above the approved ceiling?",
      bound.outcome,
      bound.detail,
    ];
  },
};

function recovery(action, f, bound) {
  const warning =
    bound?.outcome === "over"
      ? "Hold for revised approval. "
      : bound?.outcome === "unknown"
        ? "Hold for manual review. "
        : "";
  switch (action) {
    case "supplier":
      return {
        title: "Confirm the source with the supplier",
        note:
          "Please confirm which input applies. " +
          probes.source(f)[2] +
          " The refreshed result is " +
          f.format(f.refreshed) +
          (f.prior
            ? ". Can you confirm when the change took effect?"
            : ". Could you provide the earlier approved rate and its date?"),
      };
    case "client":
      return {
        title: "Request revised client approval",
        note:
          "The updated value of " +
          f.format(f.value) +
          " exceeds our approved ceiling. " +
          bound.detail +
          " Please confirm the revised amount before we proceed.",
      };
    case "recipient":
      return {
        title: "Prepare the recipient instructions",
        note:
          warning +
          "Extract both original workbooks together. The report opens at " +
          f.format(f.open) +
          ". Refresh trusted links in LibreOffice Calc and check " +
          f.name +
          " for " +
          f.format(f.refreshed) +
          " before relying on it.",
      };
    case "history":
      return {
        title: "Request the earlier evidence",
        note: "Could you provide the approved ZIP and its trusted receipt so I can compare the same report and linked source? Please keep the originals together.",
      };
    default:
      return {
        title: "Paused for your review",
        note: "Confirm the goal and source before proceeding. The original verification still applies.",
      };
  }
}
function permitted(action, f, bound, observations) {
  if (action === "stop") return true;
  if (action === "supplier") return observations.includes("source:changed");
  if (action === "client") return observations.includes("ceiling:over");
  if (action === "history")
    return (
      observations.length > 0 &&
      (!f.prior || observations.includes("versions:unknown"))
    );
  if (action === "recipient")
    return observations.some((o) => /^(missing|impact):/.test(o));
  return (
    Object.hasOwn(probes, action) &&
    observations.length < 2 &&
    !observations.some((o) => o.startsWith(action + ":")) &&
    (action !== "versions" || !!f.prior) &&
    (action !== "ceiling" || !!bound)
  );
}

// Only the decision function can use the network. It never receives the facts.
export async function inquire(f, limit, goal, decide, show = () => {}) {
  const bound = constraint(f, limit);
  if (!goal.trim() || new TextEncoder().encode(goal).length > 160)
    throw Error("Enter a short goal (up to 160 bytes).");
  const observations = [],
    steps = [];
  for (let round = 0; round < 3; round++) {
    const frame = {
      goal,
      history: !!f.prior,
      limit: !!bound,
      observations: [...observations],
    };
    const choice = await decide(frame);
    const action = choice?.action;
    if (
      typeof action !== "string" ||
      Object.keys(choice).length !== 1 ||
      !permitted(action, f, bound, observations)
    )
      throw Error("Invalid investigation step.");
    if (!Object.hasOwn(probes, action))
      return { steps, action, bound, ...recovery(action, f, bound) };
    const [question, outcome, detail] = probes[action](f, bound);
    const step = { action, question, outcome, detail };
    steps.push(step);
    observations.push(action + ":" + outcome);
    show(step);
  }
  throw Error("Investigation limit reached.");
}

// An earlier release may explain the limit. Only the user can confirm its terms.
export function recoverySteps(f, limit, action) {
  const bound = constraint(f, limit);
  const steps = [];
  if (!f.prior)
    steps.push(
      "No earlier source to compare. A cached value cannot prove a change in the source. Ask for the earlier ZIP and trusted receipt.",
    );
  else if (action === "supplier")
    steps.push("Confirm the input and effective date with the supplier.");
  if (action === "history" && f.prior)
    steps.push(
      "Compare the earlier ZIP with its original receipt before relying on the earlier figure.",
    );
  if (bound?.outcome === "over") {
    if (f.prior && decimal(f.prior.refresh) === decimal(limit)) {
      steps.push(
        "The earlier displayed result matches the ceiling. Reopen that ZIP with its receipt and confirm which terms still apply.",
      );
    }
    steps.push(
      "Request revised approval if the higher amount stands. Keep this version on hold.",
    );
  } else if (bound?.outcome === "unknown")
    steps.push("Check the units and precision with the author before release.");
  if (action === "recipient")
    steps.push(
      "Keep both workbooks together and confirm the recipient can refresh trusted links.",
    );
  if (!steps.length)
    steps.push("Review the source and the recipient warning before sharing.");
  return steps;
}
