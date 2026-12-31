import { readReceipt } from "../receipt.js";

// Device storage is untrusted. Persist a projection, never a ticket, file or
// question. Revalidate every read. Only the server can authorize a release.
const observationsSlot = "fornivo.observations.v1";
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
  const raw = store.getItem(observationsSlot);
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
      return store.getItem(observationsSlot) !== null;
    },
    set(enabled) {
      if (!enabled) store.removeItem(observationsSlot);
      else if (!this.enabled) store.setItem(observationsSlot, "[]");
    },
    recordCheck(receipt, pins) {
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
      store.setItem(observationsSlot, encoded);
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

const hash = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export function fingerprint(selection, checked) {
  const entry = {
    archive: selection.archive,
    files: selection.files.map(({ sha256 }) => ({ sha256 })),
    table: Boolean(selection.table),
    date: checked.slice(0, 10),
  };
  if (!valid(entry)) throw new Error("Invalid receipt fingerprints.");
  return entry;
}
function valid(entry) {
  return (
    hash(entry?.archive) &&
    typeof entry.table === "boolean" &&
    typeof entry.date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(entry.date) &&
    Array.isArray(entry.files) &&
    entry.files.length === (entry.table ? 1 : 2) &&
    entry.files.every((f) => hash(f?.sha256))
  );
}

// Local storage is a hint only. Never trust it for results, tickets or exports.
export function stored(storage, slot, limit) {
  const text = storage.getItem(slot);
  if (text === null) return null;
  if (text.length > 4096) throw new Error();
  const list = JSON.parse(text);
  if (!Array.isArray(list) || list.length > limit || !list.every(valid))
    throw new Error();
  return list.map((row) => fingerprint(row, row.date));
}
