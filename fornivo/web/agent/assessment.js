import { difference } from "../comparison.js";

// Assess already verified observations. The server alone decides export eligibility.
export function assess({ selection, result }) {
  if (selection.table)
    return {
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
          reason: `${name} kept the same display, but its saved, calculated or linked values differed.`,
        },
      ];
    return [];
  });
  if (result.readiness === "REFRESH REQUIRED" || changes.length) {
    const first =
      changes[0]?.reason ??
      "Calc detected a change in the saved or linked data.";
    return {
      action: "Review before sending",
      changes,
      reason: `${first} Confirm the source, then ask recipients to extract both files together and refresh trusted links in Calc.`,
    };
  }
  return {
    action: "Keep the files together",
    changes,
    reason:
      "The linked values matched in Calc. Share the complete ZIP and ask the recipient to extract both originals together.",
  };
}

export function historyAdvice(previous, current) {
  if (!previous) return "";
  if (previous.archive === current.archive)
    return "This exact ZIP was checked earlier in this tab. Its receipt covers those bytes only. Run again only if you need a fresh check.";
  if (
    !previous.table &&
    !current.table &&
    previous.files[0].sha256 === current.files[0].sha256 &&
    previous.files[1].sha256 !== current.files[1].sha256
  ) {
    const oldValues = new Map(
      previous.checks.map((c) => [c.sheet + "!" + c.cell, c.source_value]),
    );
    const affected = current.checks
      .filter((c) => oldValues.get(c.sheet + "!" + c.cell) !== c.source_value)
      .map((c) => c.sheet + "!" + c.cell);
    const impact = affected.length
      ? " Linked inputs changed for " + affected.join(", ") + "."
      : " The linked inputs in this review look unchanged.";
    return (
      "Same report, different source file." +
      impact +
      " The earlier receipt cannot cover this pair. Verify the new release before sending."
    );
  }
  return "The files differ from the last check of this name in this tab. Review and verify this selection separately.";
}

// Memory is local to the open workspace page. Retain no file bytes or credentials.
export function releaseMemory() {
  const recent = [];
  function find(s) {
    return (
      recent.find((p) => p.archive === s.archive) ??
      recent.find(
        (p) => !s.table && !p.table && s.files[0].sha256 === p.files[0].sha256,
      ) ??
      recent.find(
        (p) => !!s.table === !!p.table && s.files[0].name === p.files[0].name,
      )
    );
  }
  return {
    review: (s) => historyAdvice(find(s), s),
    remember(s) {
      const index = recent.findIndex((p) => p.archive === s.archive);
      if (index >= 0) recent.splice(index, 1);
      recent.unshift({
        archive: s.archive,
        table: !!s.table,
        files: s.files.map(({ name, sha256 }) => ({ name, sha256 })),
        checks: s.checks?.map(({ sheet, cell, source_value }) => ({
          sheet,
          cell,
          source_value,
        })),
      });
      recent.length = Math.min(5, recent.length);
    },
    clear() {
      recent.length = 0;
    },
    get size() {
      return recent.length;
    },
  };
}
