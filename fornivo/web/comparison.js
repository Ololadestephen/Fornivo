// Values are formatted by Calc. Only compute deltas on plain decimals.
export function difference(a, b) {
  const decimal = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?$/;
  if (
    ![a, b].every((v) => decimal.test(v) && v.replace(/\D/g, "").length <= 15)
  )
    return "Changed";
  const precision = Math.max(
    ...[a, b].map((v) => v.split(".")[1]?.length || 0),
  );
  const scale = 10 ** precision;
  const x = Math.round(Number(a) * scale),
    y = Math.round(Number(b) * scale);
  if (![x, y, y - x].every(Number.isSafeInteger) || x === y)
    return "Display changed";
  const value = ((y - x) / scale).toFixed(precision);
  const percent =
    x > 0
      ? " (" +
        (((y - x) * 100) / x).toLocaleString("en-US", {
          maximumFractionDigits: 2,
          signDisplay: "exceptZero",
        }) +
        "%)"
      : "";
  return (y > x ? "+" : "") + value + percent;
}
export function compare(a, b) {
  if (Boolean(a.table) !== Boolean(b.table))
    throw new Error("Choose two workbook releases or two table releases.");
  const files = a.files.map((file, i) => ({
    name: file.name,
    other: b.files[i].name,
    same: file.pin === b.files[i].pin,
  }));
  const rows = [];
  function row(label, left, right, numeric = false) {
    const delta =
      left == null
        ? "Added"
        : right == null
          ? "Removed"
          : left === right
            ? "Unchanged"
            : numeric
              ? difference(String(left), String(right))
              : "Changed";
    rows.push([label, left ?? "Absent", right ?? "Absent", delta]);
  }
  if (a.table) {
    for (const [key, name] of [
      ["format", "Format"],
      ["rows", "Rows"],
      ["columns", "Columns"],
    ])
      row(name, a.table[key], b.table[key], key !== "format");
  } else {
    const index = (r) => new Map(r.cells.map((c) => [c.name, c]));
    const left = index(a),
      right = index(b);
    for (const name of new Set([...left.keys(), ...right.keys()])) {
      const x = left.get(name),
        y = right.get(name);
      if (x?.source != null && y?.source != null && x.source !== y.source)
        row(name + " · Source value", x.source, y.source, true);
      if (x && y)
        for (const [field, label] of [
          ["saved", "Saved"],
          ["open", "On open"],
        ])
          if (x[field] !== y[field])
            row(name + " · " + label, x[field], y[field], true);
      row(name + " · Refreshed", x?.refresh, y?.refresh, true);
    }
  }
  return {
    files,
    rows,
    identical: a.archive === b.archive,
    engineChanged: a.engine !== b.engine,
  };
}
