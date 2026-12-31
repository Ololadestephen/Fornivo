import { readReceipt } from "../receipt.js";

// Device storage is untrusted. Persist a projection, never a ticket, file or
// question. Revalidate every read. Only the server can authorize a release.
const KEY = "fornivo.observations.v1";
function project(receipt) {
  const { checked, result: r, selection: s } = receipt;
  const common = { checked, result: r.readiness, zip_sha256: s.archive };
  if (s.table) return { ...common, table: s.table };
  return {
    ...common,
    report_sha256: s.files[0].sha256,
    source_sha256: s.files[1].sha256,
    engine: r.engine,
    missing_source: r.missing.status,
    cells: s.checks.map(({ sheet, cell, saved, source_value }, i) => ({
      sheet,
      cell,
      saved,
      source_value,
      on_open: r.bundle.initial.cells[i].display,
      after_refresh: r.bundle.full_update_calculate_all.cells[i].display,
    })),
  };
}
function records(store) {
  const raw = store.getItem(KEY);
  if (!raw || raw.length > 1024 * 1024) throw Error("History unavailable");
  const items = JSON.parse(raw);
  if (!Array.isArray(items) || items.length > 5) throw Error("Invalid history");
  return items.map((row) => ({
    row,
    record: readReceipt(JSON.stringify(row)),
  }));
}
export function journal(store) {
  return {
    get enabled() {
      return store.getItem(KEY) !== null;
    },
    set(enabled) {
      if (!enabled) store.removeItem(KEY);
      else if (!this.enabled) store.setItem(KEY, "[]");
    },
    save(receipt, pins) {
      if (!this.enabled) return;
      const entry = project(receipt);
      readReceipt(JSON.stringify(entry));
      const remaining = records(store).filter(
        ({ record }) =>
          record.archive !== entry.zip_sha256 &&
          pins.some((p) => p.archive === record.archive),
      );
      const encoded = JSON.stringify(
        [entry, ...remaining.map((r) => r.row)].slice(0, 5),
      );
      if (encoded.length > 1024 * 1024) throw Error("History too large");
      store.setItem(KEY, encoded);
    },
    lookup(p) {
      if (!this.enabled) return;
      return records(store).find(
        ({ record: r }) =>
          r.archive === p.archive &&
          (p.table
            ? r.table?.sha256 === p.files[0].sha256
            : r.report === p.files[0].sha256 && r.source === p.files[1].sha256),
      )?.record;
    },
  };
}
export function summarize(receipt) {
  return readReceipt(JSON.stringify(project(receipt)));
}

// Compare the same report cells only. Do not infer amounts or units.
export function compareInputs(selection, baseline, receipt) {
  if (
    !baseline?.cells ||
    selection.table ||
    baseline.report !== selection.files[0].sha256
  )
    return [];
  const changed = [];
  for (const [i, c] of selection.checks.entries()) {
    const name = c.sheet + "!" + c.cell;
    const prior = baseline.cells.find((cell) => cell.name === name);
    if (!prior) continue;
    if (prior.source === null) {
      const refreshed =
        receipt?.result.bundle.full_update_calculate_all.cells[i].display;
      if (refreshed != null && refreshed !== prior.refresh)
        changed.push({
          name,
          detail: `${name} previously refreshed to ${prior.refresh}. This check refreshed to ${refreshed}. The earlier receipt did not include the input value.`,
        });
      continue;
    }
    if (prior.source === c.source_value) continue;
    const current =
      receipt?.result.bundle.full_update_calculate_all.cells[i].display;
    changed.push({
      name,
      detail:
        `${c.source_sheet}!${c.source_cell} changed from ${prior.source} to ${c.source_value}. ${name} previously refreshed to ${prior.refresh}.` +
        (current == null ? "" : ` This check refreshed to ${current}.`),
    });
  }
  return changed;
}
