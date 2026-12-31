// No network or extraction. Accept only Fornivo's bounded, stored ZIP layout.
const MAX_FILE = 2 * 1024 * 1024;
const invalid = "Choose a complete Fornivo ZIP and its original JSON receipt.";
function requireMatch(ok, message = invalid) {
  if (!ok) throw new Error(message);
}
function hash(value) {
  requireMatch(typeof value === "string" && /^[a-f0-9]{64}$/.test(value));
  return value;
}
export async function sha256(blob) {
  const bytes = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
function field(value) {
  requireMatch(
    typeof value === "string" &&
      value.trim() &&
      value.length <= 256 &&
      !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(value),
  );
  return value;
}
function normalize(record) {
  if (!record.selection) return record;
  const { selection: s, result: r, checked } = record;
  const common = { checked, result: r.readiness, zip_sha256: s.archive };
  if (s.table) {
    requireMatch(
      r.original.payload === s.table.sha256 && r.replay.payload === s.archive,
    );
    return { ...common, table: s.table };
  }
  requireMatch(
    s.files.length === 2 &&
      r.missing.payload === s.files[0].sha256 &&
      r.bundle.payload === s.archive &&
      r.bundle.status === "CALCULATED" &&
      r.bundle.engine === r.engine,
  );
  return {
    ...common,
    engine: r.engine,
    report_sha256: s.files[0].sha256,
    source_sha256: s.files[1].sha256,
    missing_source: r.missing.status,
    cells: s.checks.map((c, i) => ({
      ...c,
      on_open: r.bundle.initial.cells[i].display,
      after_refresh: r.bundle.full_update_calculate_all.cells[i].display,
    })),
  };
}
function tableInfo(table) {
  const { format, rows, columns, sha256 } = table;
  requireMatch(
    ["CSV", "TSV"].includes(format) &&
      Number.isInteger(rows) &&
      rows > 0 &&
      rows <= 50000 &&
      Number.isInteger(columns) &&
      columns > 0 &&
      columns <= 256 &&
      columns * rows <= 200000,
  );
  return { format, rows, columns, sha256: hash(sha256) };
}
function workbookInfo(record) {
  requireMatch(
    ["REFRESH REQUIRED", "VERIFIED ON TESTED ENGINE"].includes(record.result) &&
      record.missing_source === "BLOCKED_MISSING_SOURCE",
  );
  requireMatch(
    field(record.engine).startsWith("LibreOffice ") &&
      Array.isArray(record.cells) &&
      record.cells.length >= 1 &&
      record.cells.length <= 64,
  );
  const seen = new Set();
  const cells = record.cells.map((c) => {
    const name = field(c.sheet) + "!" + field(c.cell);
    requireMatch(/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(c.cell) && !seen.has(name));
    seen.add(name);
    const saved = field(c.saved),
      open = field(c.on_open),
      refresh = field(c.after_refresh);
    requireMatch(
      Number.isFinite(Number(saved)) &&
        (record.result === "REFRESH REQUIRED" || open === refresh),
    );
    return {
      name,
      saved,
      open,
      refresh,
      source: c.source_value == null ? null : field(c.source_value),
    };
  });
  return {
    cells,
    engine: record.engine,
    report: hash(record.report_sha256),
    source: hash(record.source_sha256),
  };
}
export function readReceipt(text) {
  try {
    const record = normalize(JSON.parse(text));
    const checked = field(record.checked);
    requireMatch(
      /^\d{4}-\d\d-\d\dT/.test(checked) && Number.isFinite(Date.parse(checked)),
    );
    const details =
      record.result === "STRUCTURE VERIFIED"
        ? { table: tableInfo(record.table) }
        : workbookInfo(record);
    return {
      ...details,
      checked,
      status: record.result,
      archive: hash(record.zip_sha256),
    };
  } catch {
    throw new Error(
      "Unsupported or incomplete receipt. Use Verification.json or Fornivo-receipt.json.",
    );
  }
}
function member(view, pos, central, extension) {
  const u16 = (n) => view.getUint16(n, true),
    u32 = (n) => view.getUint32(n, true);
  requireMatch(
    u32(pos) === 0x04034b50 &&
      u32(central) === 0x02014b50 &&
      u32(central + 42) === pos,
  );
  const length = u16(pos + 26),
    size = u32(pos + 18);
  requireMatch(
    size > 0 &&
      size <= MAX_FILE &&
      size === u32(pos + 22) &&
      length > 0 &&
      length <= 2048,
  );
  requireMatch(
    [0, 2048].includes(u16(pos + 6)) &&
      u16(pos + 8) === 0 &&
      u16(pos + 28) === 0 &&
      u32(central + 30) === 0 &&
      u16(central + 34) === 0 &&
      u32(central + 38) === 0o100600 * 65536,
  );
  for (let i = 0; i < 26; i++)
    requireMatch(view.getUint8(pos + 4 + i) === view.getUint8(central + 6 + i));
  const nameAt = pos + 30,
    start = nameAt + length,
    end = start + size;
  const decode = (offset) =>
    new TextDecoder("utf-8", { fatal: true }).decode(
      new Uint8Array(view.buffer, offset, length),
    );
  const name = decode(nameAt);
  requireMatch(
    name === decode(central + 46) &&
      name.toLowerCase().endsWith("." + extension) &&
      !/[\\:\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(name) &&
      name.split("/").every((part) => part && !part.startsWith(".")),
  );
  return { name, start, end, central: central + 46 + length };
}
async function members(zip, receipt) {
  const view = new DataView(await zip.arrayBuffer());
  const footer = view.byteLength - 22;
  const pins = receipt.table
    ? [receipt.table.sha256]
    : [receipt.report, receipt.source];
  requireMatch(
    view.getUint32(footer, true) === 0x06054b50 &&
      view.getUint32(footer + 4, true) === 0 &&
      view.getUint16(footer + 8, true) === pins.length &&
      view.getUint16(footer + 10, true) === pins.length &&
      view.getUint16(footer + 20, true) === 0,
  );
  const directory = view.getUint32(footer + 16, true);
  requireMatch(directory + view.getUint32(footer + 12, true) === footer);
  let pos = 0,
    central = directory;
  const files = [];
  for (const pin of pins) {
    const entry = member(
      view,
      pos,
      central,
      receipt.table?.format.toLowerCase() ?? "xlsx",
    );
    requireMatch(
      entry.end <= directory &&
        !files.some((f) => f.name.toLowerCase() === entry.name.toLowerCase()),
    );
    requireMatch(
      (await sha256(zip.slice(entry.start, entry.end))) === pin,
      "A file inside the ZIP differs from the receipt.",
    );
    files.push({ name: entry.name, pin });
    pos = entry.end;
    central = entry.central;
  }
  requireMatch(pos === directory && central === footer);
  return files;
}
export async function checkPair(zip, document) {
  requireMatch(document && document.size > 0 && document.size <= 512 * 1024);
  return checkArchive(zip, readReceipt(await document.text()));
}

// A recorded set of pins can also be checked without inventing a receipt.
export async function checkArchive(zip, receipt) {
  requireMatch(zip && zip.size >= 22 && zip.size <= 2 * MAX_FILE + 65536);
  requireMatch(
    (await sha256(zip)) === receipt.archive,
    "ZIP mismatch. This receipt does not cover these bytes. Ask the sender for the original pair.",
  );
  try {
    return { ...receipt, files: await members(zip, receipt) };
  } catch (e) {
    if (e instanceof RangeError || e instanceof TypeError)
      throw new Error(invalid);
    throw e;
  }
}
