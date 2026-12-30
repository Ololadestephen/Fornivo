import { $, esc, icon, main } from "./shared.js";

const stage = $("#stage");
let files = [],
  ticket = "",
  busy = false;

function show(step, html) {
  $("#steps").innerHTML = ["Upload", "Review", "Results"]
    .map((name, i) =>
      i === step
        ? `<b aria-current="step">${i + 1}. ${name}</b>`
        : `<span>${i + 1}. ${name}</span>`,
    )
    .join("");
  stage.innerHTML = html;
  if (step !== 0) main.focus({ preventScroll: true });
}

function button(id, label, glyph, cls = "btn primary") {
  return `<button id="${id}" class="${cls}">${glyph ? icon(glyph) : ""}${label}</button>`;
}
const restart = button("restart", "Start over", null, "jump");

async function task(message, fn) {
  if (busy) return;
  busy = true;
  $("#error").textContent = "";
  $("#progress").textContent = message;
  stage.inert = true;
  stage.setAttribute("aria-busy", "true");
  try {
    await fn();
  } catch (error) {
    $("#error").textContent = error.message;
  } finally {
    stage.inert = false;
    stage.removeAttribute("aria-busy");
    busy = false;
    $("#progress").textContent = "";
  }
}

async function send(action, consent = "") {
  const entries = files.map(({ name, size }) => ({ name, size }));
  const response = await fetch("/api/" + action, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Files": encodeURIComponent(JSON.stringify(entries)),
      "X-Ticket": ticket,
      "X-Approve": consent,
    },
    body: new Blob(files),
    credentials: "omit",
    redirect: "error",
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    const reason =
      result.error || "The service is unavailable. Please try again shortly.";
    if (
      action === "review" &&
      /workbook part|content type|type override|relationship|worksheet or workbook feature|workbook formatting|macro part|default types/i.test(
        reason,
      )
    ) {
      throw new Error(
        "This workbook contains unsupported features. Try a copy with visible numeric cells, simple styles and one relative link. The Judge demo includes compatible examples. No verification attempt was used.",
      );
    }
    throw new Error(reason);
  }
  if (action === "download") return response.blob();
  const data = await response.json();
  ticket = data.ticket || "";
  return data;
}

function upload(target = "") {
  if (!target) {
    files = [];
    ticket = "";
  }
  show(
    0,
    `<div class="intro"><h1>${target ? "Add the linked source" : "Verify your files"}</h1>
 <p>${target ? `Your report needs <strong>${esc(target)}</strong>. Select that workbook to continue.` : "Check linked spreadsheet values or table structure, then download the originals together in a verified ZIP."}</p></div>
 <div class="drop"><input id="picker" type="file" hidden ${target ? 'accept=".xlsx"' : 'multiple accept=".xlsx,.zip,.csv,.tsv"'}>
 ${button("choose", target ? "Choose source" : "Choose files")}
 <p>${target ? "Or drop the source file here" : "Or drop a linked XLSX pair, a ZIP of the pair, or one CSV or TSV"}</p>
 <p class="fine">Up to 2 MiB per file or 4 MiB per ZIP. Use non-sensitive files only.</p></div>
 ${target ? restart : `<a class="jump" id="example" href="/demo">${icon("cell")}Judge demo</a>`}`,
  );
  const picker = $("#picker"),
    drop = $(".drop");
  $("#choose").onclick = () => picker.click();
  picker.onchange = () => choose([...picker.files]);
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add("over");
  };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    choose([...e.dataTransfer.files]);
  };
  function choose(selected) {
    picker.value = "";
    if (selected.length)
      task("Reading your selection…", () =>
        review(target ? [files[0], ...selected] : selected, false),
      );
  }
}

function trySample() {
  return task("Preparing the sample…", async () => {
    const response = await fetch("/example.zip");
    if (!response.ok) throw new Error("The sample is unavailable.");
    await review([new File([await response.blob()], "Sample.zip")], true);
  });
}

function list(summary) {
  return summary.files
    .map(
      (f) =>
        `<div class="fileline">${icon("cell", 24)}<div><strong>${esc(f.name)}</strong><br><small>${f.size.toLocaleString()} bytes, SHA-256 ${esc(f.sha256)}</small></div></div>`,
    )
    .join("");
}
function describeTable(table) {
  return `${table.format} with ${table.rows.toLocaleString()} rows including any header and ${table.columns} columns`;
}
function consent(label) {
  return `<label><input id="approve" type="checkbox"> ${label}</label>`;
}

async function review(selected, sample) {
  if (
    selected.length > 2 ||
    selected.some(
      (f) =>
        !/\.(csv|tsv|xlsx|zip)$/i.test(f.name) ||
        !f.size ||
        f.size > (/\.zip$/i.test(f.name) ? 4 : 2) * 1048576,
    )
  )
    throw new Error("Choose a supported file within the size limits.");
  files = selected;
  const { summary, missing } = await send("review");
  if (missing) return upload(missing);
  show(
    1,
    `<h1>Review ${sample ? "the sample" : "your files"}</h1>
 <p>${summary.table ? describeTable(summary.table) : `${summary.checks.length} linked cell${summary.checks.length === 1 ? "" : "s"}. The report and its source will be checked in LibreOffice Calc.`}</p>
 ${list(summary)}
 <p>${summary.table ? "Two workers check the plain table before and after packaging. Data accuracy and formulas are outside this check." : "One worker opens the report without its source. The second opens the ZIP contents and refreshes links in a fresh profile."}</p>
 ${consent("I approve these exact files for verification.")}
 <div class="actions">${button("verify", "Run verification", "shield")}${restart}</div>`,
  );
  enable("#verify", () =>
    task("Running both checks. This can take about a minute…", async () => {
      const { receipt } = await send("verify", "verify");
      results(receipt);
    }),
  );
}
function enable(selector, fn) {
  const btn = $(selector);
  btn.disabled = true;
  $("#approve").onchange = (e) => {
    btn.disabled = !e.target.checked;
  };
  btn.onclick = fn;
}

function cells(summary, result) {
  const initial = result.bundle.initial.cells,
    final = result.bundle.full_update_calculate_all.cells;
  return `<div class="scroll"><table><thead><tr><th>Cell</th><th>Saved</th><th>On open</th><th>After refresh</th></tr></thead><tbody>${summary.checks.map((c, i) => `<tr><td>${esc(c.sheet)}!${esc(c.cell)}</td><td>${esc(c.saved)}</td><td>${esc(initial[i].display)}</td><td>${esc(final[i].display)}</td></tr>`).join("")}</tbody></table></div><p class="fine">${esc(result.engine)}. Missing-source control confirmed. Values apply only to these uploaded versions.</p>`;
}
function save(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

function results(receipt) {
  const { selection: s, result: r } = receipt;
  const refresh = r.readiness === "REFRESH REQUIRED";
  show(
    2,
    `<h1>${refresh ? "Refresh required" : s.table ? "Table structure verified" : "Linked values match"}</h1>
 <p class="${refresh ? "alert" : "success"}">${refresh ? "The original report can open with stale values. Unzip both files together and refresh links before using the results." : s.table ? "Row widths and file bytes matched after ZIP replay. No formulas were calculated." : "The linked values matched on the tested engine. Keep both files together when extracting."}</p>
 ${s.table ? `<p>${describeTable(s.table)}</p>` : cells(s, r)}${list(s)}
 ${consent("I approve export of the whole original files." + (refresh ? " I understand that recipients must refresh links." : ""))}
 <div class="actions">${button("download", "Download ZIP")}${button("receipt", "Save receipt", "receipt", "btn")}${restart}</div>`,
  );
  $("#receipt").onclick = () =>
    save(
      new Blob([JSON.stringify(receipt, null, 2)], {
        type: "application/json",
      }),
      "Fornivo-receipt.json",
    );
  enable("#download", () =>
    task("Checking the ZIP against the receipt…", async () => {
      const blob = await send(
        "download",
        refresh ? "export-refresh" : "export",
      );
      const hash = await crypto.subtle.digest(
        "SHA-256",
        await blob.arrayBuffer(),
      );
      if (
        Array.from(new Uint8Array(hash), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join("") !== s.archive
      )
        throw new Error("ZIP mismatch. Start a new review.");
      save(blob, refresh ? "Fornivo-refresh-required.zip" : "Fornivo.zip");
    }),
  );
}
stage.addEventListener("click", (e) => {
  if (e.target.closest("#restart")) {
    $("#error").textContent = "";
    upload();
  }
});
upload();
if (new URLSearchParams(location.search).get("sample") === "1") {
  history.replaceState(null, "", "/workspace");
  trySample();
}
