import { esc } from "./shared.js";
import { compare } from "./comparison.js";

function table(labels, rows) {
  return `<div class="scroll"><table><thead><tr>${labels.map((l) => `<th scope="col">${esc(l)}</th>`).join("")}</tr></thead>
 <tbody>${rows.map((row) => `<tr>${row.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function details(r) {
  if (r.table)
    return `<p>${r.table.format} · ${r.table.rows} rows · ${r.table.columns} columns. Check data accuracy separately.</p>`;
  return (
    table(
      ["Cell", "Saved", "On open", "Refreshed"],
      r.cells.map((c) => [c.name, c.saved, c.open, c.refresh]),
    ) +
    `<p>Recorded in ${esc(r.engine)}. The missing source blocked verification.</p>`
  );
}

export function releaseView(r, index) {
  const refresh = r.status === "REFRESH REQUIRED";
  return `<section class="release">
 <div class="result-title"><h2>${index ? "B" : "A"} · ${esc(r.label)}</h2><span class="match">ZIP and files match</span></div>
 <p>Checked ${esc(new Date(r.checked).toUTCString())} · Latest inputs unknown</p>
 <p><strong class="${refresh ? "warning" : ""}">${esc(r.status)}</strong> ${refresh ? "Extract both workbooks together. Refresh trusted links before using the figures." : ""}</p>
 ${details(r)}
 <details><summary>Files and SHA-256 hashes</summary>
 ${[...r.files, { name: "Complete ZIP", pin: r.archive }, { name: "JSON receipt", pin: r.receiptHash }].map((f) => `<p>${esc(f.name)}<code>${esc(f.pin)}</code></p>`).join("")}
 ${r.pins?.map((p) => `<p>Box · ${esc(p.name)} · File ${esc(p.id)} · Version ${esc(p.version)}</p>`).join("") ?? ""}</details>
 <button class="jump" data-remove="${index}">Remove release ${index ? "B" : "A"}</button></section>`;
}
export function comparisonView(a, b) {
  const { files, rows, identical, engineChanged } = compare(a, b);
  const stableReport = !a.table && files[0].same && !files[1].same;
  const summary = identical
    ? "Both ZIPs contain identical bytes."
    : stableReport
      ? "The report stayed the same. The linked source changed."
      : "The ZIPs differ. Files are paired by their role in each release.";
  return `<section class="comparison"><h2>What changed?</h2><p>${summary}</p>
 ${files.map((f) => `<div class="file"><span>${esc(f.name)}${f.name === f.other ? "" : " / " + esc(f.other)}</span><strong class="${f.same ? "" : "changed"}">${f.same ? "Same bytes" : "Changed bytes"}</strong></div>`).join("")}
 ${table(["Recorded result", "A", "B", "Difference"], rows)}
 ${engineChanged ? "<p>The receipts list different engine versions.</p>" : ""}
 <p>${a.table ? "Dimensions describe structure only." : "Cells are paired by sheet and address. Compare the same report layout for meaningful differences."}</p></section>`;
}
