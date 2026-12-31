import { difference } from "../comparison.js";

export function sameSelection(a, b) {
  return (
    Boolean(b?.archive) &&
    a.archive === b.archive &&
    !!a.table === !!b.table &&
    a.files.length === b.files.length &&
    a.files.every((f, i) => f.sha256 === b.files[i].sha256)
  );
}

// Advice never confers authorization. The service still enforces checks and consent.
export function reviewAction({ unsupported, missing, previous, current }) {
  if (unsupported)
    return {
      kind: "stop",
      action: "Unsupported workbook",
      reason:
        "Use a single relative cell link with supported numeric arithmetic. Leave the original untouched. No verification attempt was used.",
    };
  if (missing)
    return {
      kind: "request",
      action: "Add the linked source",
      reason: "Select the exact workbook named in the report.",
    };
  if (previous && sameSelection(previous, current))
    return {
      kind: "reuse",
      action: "Check the previous receipt",
      reason:
        "This exact ZIP was checked earlier. Its receipt covers those bytes only. Run again only if you need a fresh check.",
    };
  if (
    previous &&
    current &&
    !previous.table &&
    !current.table &&
    previous.files[0].sha256 === current.files[0].sha256 &&
    previous.files[1].sha256 !== current.files[1].sha256
  )
    return {
      kind: "recheck",
      action: "Verify the changed source",
      reason: "Same report, different source file.",
    };
  return {
    kind: "review",
    action: "Review the selection",
    reason: previous
      ? "The files differ from the last check of this name in this tab. Review and verify this selection separately."
      : "",
  };
}

export function releaseAction(readiness, changes, subject = "release") {
  if (readiness === "REFRESH REQUIRED" || changes.length)
    return {
      kind: "hold",
      action: "Review before sending",
      decision: "Hold the " + subject,
    };
  if (readiness === "VERIFIED ON TESTED ENGINE")
    return {
      kind: "package",
      action: "Keep the files together",
      decision: "Prepare the " + subject,
    };
  throw new Error("No confirmed workbook result.");
}

// Rank by evidence of linked input drift, then by the number of affected
// report cells. Never compare dollar amounts across unknown units.
function prioritize(changes, checks, before, after) {
  const groups = new Map();
  for (const change of changes) {
    const { index } = change;
    const check = checks[index];
    const key = JSON.stringify([check.source_sheet, check.source_cell]);
    if (!groups.has(key)) groups.set(key, { linkedChange: false, cells: [] });
    const group = groups.get(key);
    group.linkedChange ||= before[index].linked !== after[index].linked;
    group.cells.push(change);
  }
  return [...groups.values()].sort(
    (a, b) =>
      Number(b.linkedChange) - Number(a.linkedChange) ||
      b.cells.length - a.cells.length,
  );
}

// Assess already verified observations. The server alone decides export eligibility.
export function assess({ selection, result }) {
  if (selection.table)
    return {
      kind: "table",
      reason:
        "The packaged table matches the original. Review the meaning of the data separately before sharing.",
      changes: [],
      action: "Check the data",
    };
  const before = result.bundle.initial.cells;
  const after = result.bundle.full_update_calculate_all.cells;
  const changes = selection.checks.flatMap((check, i) => {
    const first = before[i],
      last = after[i];
    const name = check.sheet + "!" + check.cell;
    if (first.display !== last.display) {
      const delta = difference(first.display, last.display);
      return [
        {
          name,
          index: i,
          reason: `${name} opened at ${first.display} and showed ${last.display} after refresh. ${delta.startsWith("+") || delta.startsWith("-") ? "The displayed difference is " + delta + "." : ""}`,
        },
      ];
    }
    if (
      Number(check.saved) !== first.value ||
      first.value !== last.value ||
      first.linked !== last.linked
    )
      return [
        {
          name,
          index: i,
          reason: `${name} kept the same display, but its saved, calculated or linked values differed.`,
        },
      ];
    return [];
  });
  const advice = releaseAction(result.readiness, changes);
  if (advice.kind === "hold") {
    const groups = prioritize(changes, selection.checks, before, after);
    const ranked = groups.flatMap((group) => group.cells);
    const first =
      ranked[0]?.reason ??
      "Calc detected a change in the saved or linked data.";
    return {
      ...advice,
      changes: ranked,
      groups,
      reason: `${first} Confirm the source, then ask recipients to extract both files together and refresh trusted links in Calc.`,
    };
  }
  return {
    ...advice,
    changes,
    reason:
      "The linked values matched in Calc. Share the complete ZIP and ask the recipient to extract both originals together.",
  };
}

export function historyAdvice(previous, current) {
  const advice = reviewAction({ previous, current });
  if (advice.kind !== "recheck") return advice.reason;
  let impact = "";
  if (previous.checks) {
    const oldValues = new Map(
      previous.checks.map((c) => [c.sheet + "!" + c.cell, c.source_value]),
    );
    const affected = current.checks
      .filter((c) => oldValues.get(c.sheet + "!" + c.cell) !== c.source_value)
      .map((c) => c.sheet + "!" + c.cell);
    impact = affected.length
      ? " Linked inputs changed for " + affected.join(", ") + "."
      : " The linked inputs in this review look unchanged.";
  }
  return (
    advice.reason +
    impact +
    " The earlier receipt cannot cover this pair. Verify the new release before sending."
  );
}
