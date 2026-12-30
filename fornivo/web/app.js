"use strict";
const paths = {
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  history: "M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l3 2",
  offline: "M3 3l18 18M7 7a7 7 0 0 0-1 12h11M10 4a7 7 0 0 1 8 6 5 5 0 0 1 3 7",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9.5 9a2.6 2.6 0 1 1 4 2.2Q12 12 12 13.5M12 17h.01",
  down: "M6 9l6 6 6-6",
  right: "M9 6l6 6-6 6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  receipt: "M5 3Q5 2 6 2h8l5 5v14q0 1-1 1H6q-1 0-1-1zM14 2v6h5M9 12h6m-6 4h5",
  folder: "M2 18V6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z",
  refresh:
    "M3 5v5h5M21 19v-5h-5M3.5 10a8.6 8.6 0 0 1 16-3M20.5 14a8.6 8.6 0 0 1-16 3",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2",
  chip: "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
  cell: "M4 3h16q1 0 1 1v16q0 1-1 1H4q-1 0-1-1V4q0-1 1-1M3 9h18M3 15h18M9 3v18",
  link: "M10 13a5 5 0 0 0 7 .5l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.5l-3 3a5 5 0 0 0 7 7l2-2",
  shield: "M12 2 3.5 5v6q0 7 8.5 11 8.5-4 8.5-11V5zM8 12l3 3 5-6",
  check: "M5 12l4 4L19 6",
  ok: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7.5 12l3 3 6-6",
  close: "M6 6l12 12M18 6 6 18",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9h.01",
  lock: "M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2M7 10V7a5 5 0 0 1 10 0v3",
  copy: "M9 9h12v12H9zM5 15H3V3h12v2",
  save: "M4 3h12l5 5v13H3V3z M8 3v6h8V3M8 21v-7h8v7",
  eye: "M2 12Q12-4 22 12 12 28 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  calc: "M4 3h16v18H4zM8 7h8M8 12h.1m4 0h.1m4 0h.1M8 16h.1m4 0h.1m4 0h.1",
  branch: "M4 2v12q0 3 3 3h12m-4-4 4 4-4 4",
};
const icon = (name, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
function sheet(size = 34) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 40 40">
<path fill="#16a16d" d="M9 5Q9 2 12 2H27L36 11V35Q36 38 33 38H12Q9 38 9 35Z"/>
<path fill="#98e4b6" d="M27 2V9Q27 11 29 11H36Z"/>
<path fill="#087946" d="M9 21H36V35Q36 38 33 38H12Q9 38 9 35Z"/>
<path fill="none" stroke="#9de6bf" stroke-width="1.4" d="M19 15H32V29H19M19 20H32M19 25H32M26 15V29"/>
<rect y="11.5" width="22" height="21" rx="3" fill="#086136"/>
<path d="M6 16H9.4L11.6 20.2 13.8 16H17L13.3 22 17 28H13.5L11.4 23.8 9 28H5.8L9.6 22Z" fill="white"/></svg>`;
}
const $ = (q) => document.querySelector(q),
  main = $("#main"),
  dialog = $("#drawer");
document
  .querySelectorAll("[data-icon]")
  .forEach(
    (el) =>
      (el.outerHTML = icon(
        el.dataset.icon,
        el.dataset.icon === "help" ? 21 : 17,
      )),
  );
const esc = (v) =>
  String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const cap = (s) => s[0] + s.slice(1).toLowerCase();
const fmt = (date) =>
  new Date(date).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
const timestamp = (r) =>
  fmt(r.recorded) +
  " · " +
  new Date(r.recorded).toISOString().slice(11, 16) +
  " UTC";
const number = (r) => String(r.number).padStart(2, "0");
const base = (f) => esc(f.path.split("/").at(-1));
const label = {
  missing: "Missing source",
  rate3: "Previous source · Rate 3",
  rate4: "Latest source · Rate 4",
  replay: "Offline replay",
  fresh: "Fresh control",
};
const explanation = {
  missing:
    "Calc showed the cached value. Verification blocked because the linked source was missing.",
  rate3:
    "The archived source held 3. The report still opened at its saved value.",
  rate4:
    "The updated source held 4. The original report stayed byte-identical.",
  replay:
    "A separate offline worker reopened the exact earlier ZIP and reproduced its result.",
  fresh:
    "A separate synthetic report with an up-to-date saved value confirmed that refresh preserved the result.",
};
let data,
  release,
  tab = "files",
  toastTimer,
  requestId = 0;
const status = (r) =>
  `<span class="status ${r.currentness === "CURRENT" ? "good" : "warn"}" title="Compared with the local snapshot"><i></i>${esc(cap(r.currentness))}</span>`;
const matched = (f) =>
  `<span class="match ${f.match === "Matched" ? "yes" : "no"}">${icon(f.match === "Matched" ? "ok" : "info", 16)}${esc(f.match)}</span>`;
const button = (action, text, cls = "") =>
  `<button class="btn ${cls}" data-action="${action}">${text}</button>`;
const actionLink = (action, text) =>
  `<button class="link" data-action="${action}">${text}</button>`;
const details = (rows) =>
  `<dl>${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;
function toast(text) {
  clearTimeout(toastTimer);
  $("#notice").textContent = text;
  toastTimer = setTimeout(() => ($("#notice").textContent = ""), 4300);
}
function panel(title, body, footer = "") {
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2><button class="close" data-action="close" aria-label="Close">${icon("close", 21)}</button></div><div class="dialog-body">${body}</div>${footer ? `<div class="dialog-foot">${footer}</div>` : ""}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  dialog.querySelector(".close").focus();
}
const bottom = () =>
  `<footer><span>${icon("lock", 14)}Local workspace</span><span>Recorded synthetic data · No live Box connection</span></footer>`;
function hero(r) {
  const values = [
    ["Saved value", r.check.saved],
    ["On open", r.initial],
    ["After refresh", r.recalculated],
  ];
  return `<section class="hero card" aria-label="Verification result">
 <div class="art"></div>
 <div class="hero-content"><h2><span class="refresh-icon">${icon("refresh", 19)}</span>Refresh required</h2>
 <p>Calc showed <b>${esc(r.initial)}</b> on open and <b>${esc(r.recalculated)}</b> after refreshing the links.</p>
 <div class="values">${values.map(([name, value], i) => `${i ? `<span class="connector">${icon("arrow", 23)}</span>` : ""}<div><span>${name}</span><strong>${esc(value)}</strong></div>`).join("")}</div>
 <div class="meta"><span>${icon("cell", 15)}${esc(r.check.sheet)}!${esc(r.check.cell)}</span><span>${icon("chip", 16)}${esc(data.engine.split(" 620")[0].replace("LibreOffice ", "LibreOffice Calc "))}</span><span>${icon("clock", 15)}${fmt(r.recorded)}</span></div>
 </div></section>`;
}
function fileTable(r) {
  const rows = r.files
    .map((f, i) => {
      const c = r.check,
        cell = i
          ? c.source_sheet + "!" + c.source_cell
          : c.sheet + "!" + c.cell;
      return `<button class="row files" data-action="file" data-key="${i}">
 <span class="name">${i ? `<span class="branch">${icon("branch", 20)}</span>` : ""}${sheet(32)}<span><strong>${base(f)}</strong><small>${i ? esc(f.path) : "Root folder"}</small></span></span>
 <span class="role">${i ? "Linked source" : "Report"}</span>
 <span class="mono cell">${esc(cell)}</span><span class="mono sha">${esc(f.sha256.slice(0, 10))}…</span>
 ${matched(f)}${icon("right", 17)}</button>`;
    })
    .join("");
  return `<section class="card table" aria-label="Package dependencies"><div class="row files headings"><span>Workbook</span><span>Role</span><span>Cell</span><span>SHA-256</span><span>Snapshot</span></div>${rows}
 <div class="formula"><span class="fx">ƒx</span><code>${esc(r.check.sheet)}!${esc(r.check.cell)} = [${base(r.files[1])}]${esc(r.check.formula.split("]")[1])}</code>${actionLink("file-source", "Inspect link " + icon("arrow", 15))}</div></section>`;
}
function checkTable() {
  return `<section class="card table" aria-label="All recorded controls"><div class="row checks headings"><span>Recorded check</span><span>Saved</span><span>On open</span><span>Refreshed</span><span>Result</span></div>${data.checks
    .map(
      (
        c,
      ) => `<button class="row checks" data-action="check" data-key="${c.case}">
 <span class="name">${icon("shield")}<strong>${label[c.case]}</strong></span><span>${c.saved}</span><span>${esc(c.initial)}</span><span>${c.recalculated ?? "—"}</span><span class="${c.case === "missing" ? "no" : "yes"} match">${icon(c.case === "missing" ? "info" : "ok", 16)}${c.case === "missing" ? "Blocked as expected" : "Passed"}</span>${icon("right", 17)}</button>`,
    )
    .join("")}
 <div class="formula">${data.workers} isolated Sprites · ${data.profiles} Calc profiles · Recorded synthetic checks</div></section>`;
}
function results() {
  const r = release,
    current = r.currentness === "CURRENT",
    outdated = r.currentness === "OUTDATED";
  const action = current
    ? button("review", "Review export " + icon("arrow"), "primary")
    : outdated && r.number === 1
      ? button("latest", "Open latest " + icon("arrow"), "primary")
      : button("recheck", "Check again", "primary");
  const message = outdated
    ? "A dependency has changed. These results apply only to the archived files."
    : "The local snapshot is incomplete or unavailable. Restore the original files to check this release.";
  return `<div class="report-head">
 <div class="report-title">${sheet(47)}<div><div class="title-line"><h1><button class="selector" data-action="choose" aria-label="Choose a release of ${base(r.files[0])}">${base(r.files[0])} ${icon("down", 19)}</button></h1>${status(r)}</div>
 <div class="crumbs">${icon("folder", 15)} <span>${esc(data.name)}</span>${icon("right", 13)}<span>Release ${number(r)}</span></div></div></div>
 <div class="actions">${button("receipt", icon("receipt", 17) + "View receipt")}${action}</div></div>
 ${current ? "" : `<div class="alert">${icon("info")}<span>Export blocked. ${message}</span></div>`}
 ${hero(r)}
 <div class="section-head"><div class="tabs">${[
   ["files", "link", "Dependencies", r.files.length],
   ["checks", "shield", "Verification checks", data.checks.length],
 ]
   .map(
     ([id, sym, name, n]) =>
       `<button data-action="tab" data-key="${id}" aria-pressed="${id === tab}">${icon(sym, 17)}${name} <span>${n}</span></button>`,
   )
   .join("")}</div>
 <button class="recheck" aria-label="Recheck evidence" title="Recheck saved receipts and snapshot" data-action="recheck">${icon("refresh", 15)} Recheck evidence</button></div>
 ${tab === "files" ? fileTable(r) : checkTable()}${bottom()}`;
}
function historyPage() {
  return `<div class="history-title"><div><h1>Release history</h1><p>Saved checks for ${esc(data.name)} · Compared with the local Box snapshot</p></div>${button("recheck", icon("refresh", 16) + "Recheck evidence")}</div>
 <section class="card table" aria-label="Release history"><div class="row releases headings"><span>Report</span><span>Recorded</span><span>On open → Refreshed</span><span>Snapshot</span><span>Recipient</span></div>
 ${data.releases
   .map(
     (
       r,
     ) => `<button class="row releases" data-action="open" data-key="${r.number}"><span class="name">${sheet()}<span><strong>${base(r.files[0])}</strong><small>Release ${number(r)} · Rate ${esc(r.check.source_value)}</small></span></span>
 <span class="time">${timestamp(r)}</span><span class="change">${esc(r.initial)} ${icon("arrow", 16)} <b>${esc(r.recalculated)}</b></span>${status(r)}<span class="no match">${icon("refresh", 15)}Refresh required</span>${icon("right", 17)}</button>`,
   )
   .join("")}
 </section>
 <section class="card compare"><h2>${icon("history", 19)}What changed</h2><p>The original report is unchanged. The linked rate in ${base(data.releases[0].files[1])} changed from ${esc(data.releases[1].check.source_value)} to ${esc(data.releases[0].check.source_value)}.</p>
 ${data.releases.map((r) => `<div>Release ${number(r)} <code>${esc(r.files[1].sha256.slice(0, 16))}…</code><strong>Result ${esc(r.recalculated)}</strong></div>`).join("")}</section>${bottom()}`;
}
function render() {
  const history = location.hash === "#history";
  $("#work").setAttribute("aria-current", history ? "false" : "page");
  $("#history").setAttribute("aria-current", history ? "page" : "false");
  document.title =
    (history ? "Release history" : release.files[0].path) + " · Fornivo";
  main.innerHTML = history ? historyPage() : results();
}
async function refresh(notify = false) {
  const ticket = ++requestId;
  const old = release,
    selected = location.hash === "#release-1" ? 1 : 2;
  try {
    const response = await fetch("/api/releases", { cache: "no-store" });
    const body = await response.json();
    if (ticket !== requestId) return;
    if (!response.ok) throw new Error(body.error);
    data = body;
    release = data.releases.find((r) => r.number === selected);
    if (
      old &&
      dialog.open &&
      (old.id !== release.id ||
        old.currentness !== release.currentness ||
        old.receipt !== release.receipt)
    )
      dialog.close();
    render();
    if (notify)
      document
        .querySelector('[data-action="recheck"]')
        ?.focus({ preventScroll: true });
    if (notify)
      toast(
        release.currentness === "CURRENT"
          ? "All five receipts checked. Both files match the snapshot."
          : "Check complete. This release cannot be exported.",
      );
  } catch (error) {
    if (ticket !== requestId) return;
    dialog.close();
    data = null;
    release = null;
    main.innerHTML = `<div class="card empty"><h1>Verification unavailable</h1><p>${esc(error.message)}</p>${button("recheck", "Try again", "primary")}</div>`;
  }
}
function viewFile(i) {
  const r = release,
    f = r.files[i],
    c = r.check;
  const other = data.releases.find((item) => item.number !== r.number).files[i];
  panel(
    f.path,
    `<div class="spread">${sheet(42)}${matched(f)}</div>
 <p>${i ? "This entire source workbook is included, even cells the report never uses." : "This is the original, unchanged report. The saved formula stays intact."}</p>
 ${details([
   ["Role", i ? "Linked source" : "Report"],
   ["Location", f.path],
   ["Size", f.bytes.toLocaleString("en-US") + " bytes"],
   ["Version fingerprint", f.version],
   ["SHA-256", f.sha256],
   [
     "Across releases",
     other.sha256 === f.sha256 ? "Unchanged" : "Source changed",
   ],
 ])}
 <h3>Workbook link</h3>${details([
   ["Report cell", c.sheet + "!" + c.cell],
   ["Formula", "=" + c.formula],
   ["Source cell", c.source_sheet + "!" + c.source_cell],
   ["Source value", c.source_value],
 ])}
 <p class="muted">[1] refers to ${esc(r.files[1].path)}. Keep that path when extracting the ZIP.</p>`,
    button(
      i ? "file-report" : "file-source",
      i ? "View report" : "View source",
    ) + button("close", "Done", "primary"),
  );
}
function checkInfo(key) {
  const c = data.checks.find((check) => check.case === key);
  panel(
    label[key],
    `<p>${explanation[key]}</p>${details([
      ["Saved value", c.saved],
      ["On open", c.initial],
      ["After refresh", c.recalculated ?? "Blocked"],
      ["Recorded outcome", c.status.replaceAll("_", " ")],
      ["Engine", data.engine],
      ["Worker", "Independent Sprites 2 fork"],
      ["Access", "No Box grants · Outbound traffic denied"],
      ["Payload SHA-256", c.payload_sha256],
      ["Receipt SHA-256", c.receipt_sha256],
    ])}`,
    button("close", "Done", "primary"),
  );
}
function receipt() {
  const r = release;
  panel(
    "Verification receipt",
    `<div class="spread"><strong>Release ${number(r)}</strong>${status(r)}</div>
 <p>Recorded with synthetic workbooks on an independent Sprite. Currentness is checked against your local snapshot.</p>
 ${details([
   ["Recorded", timestamp(r)],
   ["Recipient", r.readiness],
   ["Engine", data.engine],
   ["Cell", r.check.sheet + "!" + r.check.cell],
   ["Saved value", r.check.saved],
   ["On open", r.initial],
   ["After refresh", r.recalculated],
   ["ZIP SHA-256", r.archive],
   ["Receipt SHA-256", r.receipt],
 ])}
 <p class="muted">The receipt covers these exact files. It does not establish how Excel will display them.</p>`,
    button("download", icon("download", 16) + "Download JSON", "primary"),
  );
}
function saveBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function review() {
  const r = release;
  if (r.currentness !== "CURRENT") return;
  panel(
    "Review export",
    `<p>Review both complete workbooks in Release ${number(r)}. The ZIP preserves their original bytes and folder structure.</p>
 <div class="bundle">${r.files.map((f) => `<div class="name">${sheet(31)}<span><strong>${esc(f.path)}</strong><small>${f.bytes.toLocaleString()} bytes · SHA-256 ${f.sha256.slice(0, 12)}…</small></span>${matched(f)}</div>`).join("")}</div>
 <details><summary>ZIP fingerprint</summary><code>${r.archive}</code></details>
 <label class="consent"><input type="checkbox" id="whole"><span>I approve sharing both entire workbooks, including data outside the linked cells.</span></label>
 <div class="caution"><h3>${icon("refresh", 17)}Refresh required</h3><p>Extract the entire ZIP. Keep the Inputs folder beside the report. Refresh trusted links to see ${esc(r.recalculated)} instead of ${esc(r.initial)}.</p></div>
 <label class="consent"><input type="checkbox" id="ack"><span>I understand that recipients must refresh links.</span></label>
 <p class="muted">This downloads the recorded synthetic ZIP locally. Nothing is sent to Box or to a recipient.</p><p id="export-message" role="alert"></p>`,
    button("close", "Cancel") +
      '<button disabled class="btn primary" data-action="export">' +
      icon("download", 16) +
      "Approve &amp; download</button>",
  );
}
async function exportZip(btn) {
  const r = release;
  if (!$("#whole").checked || !$("#ack").checked) return;
  btn.disabled = true;
  const message = $("#export-message");
  message.textContent = "Rechecking the local snapshot…";
  try {
    const response = await fetch("/api/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: r.id,
        paths: r.files.map((f) => f.path),
        archive: r.archive,
        receipt: r.receipt,
        whole_files: true,
        refresh: true,
      }),
    });
    if (!response.ok) throw new Error((await response.json()).error);
    const blob = await response.blob();
    const hash = Array.from(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()),
      ),
      (v) => v.toString(16).padStart(2, "0"),
    ).join("");
    if (hash !== r.archive) throw new Error("ZIP integrity check failed.");
    saveBlob(blob, "Fornivo-Report-refresh-required.zip");
    panel(
      "ZIP verified",
      `<p>The download was requested. Share these instructions with the recipient.</p><div class="caution"><h3>Refresh required</h3><p>Extract the entire ZIP. Keep the Inputs folder beside Report.xlsx. Open the report and refresh trusted workbook links. The recorded value changed from ${esc(r.initial)} to ${esc(r.recalculated)}.</p></div>`,
      button("instructions", "Save instructions") +
        button("close", "Done", "primary"),
    );
  } catch (e) {
    message.textContent = e.message;
    btn.disabled = false;
  }
}
function openRelease(n) {
  dialog.close();
  tab = "files";
  const hash = "#release-" + n;
  if (location.hash === hash) refresh();
  else location.hash = hash;
}
function choose() {
  panel(
    "Choose a release",
    `<p>${esc(data.name)} · Local Box snapshot</p>${data.releases.map((r) => `<button class="choice" data-key="${r.number}" data-action="open"><span class="name">${sheet()}<span><strong>${base(r.files[0])}</strong><small>Release ${number(r)} · Rate ${esc(r.check.source_value)}</small></span></span>${status(r)}${icon("right", 17)}</button>`).join("")}`,
    button("history", "Release history"),
  );
}
const actions = {
  help: () =>
    panel(
      "About this workspace",
      `<h3>Local mode</h3><p>This workspace uses two recorded synthetic releases. No Box account or running Sprite is needed.</p>
 <h3>Review the files</h3><p>Select a workbook to see its hash and linked cell. Recheck evidence validates the saved receipts and compares both files with your local Box snapshot.</p>
 <h3>Read the results</h3><p>On open shows the recorded display with updates disabled. After refresh shows the result of an explicit recalculation in LibreOffice Calc.</p>
 <h3>Export safely</h3><p>Only a matching release can be downloaded. Review both files and the recipient instructions. A changed file requires a new independent check.</p>`,
      button("close", "Got it", "primary"),
    ),
  choose,
  receipt,
  review,
  close: () => dialog.close(),
  "file-source": () => viewFile(1),
  "file-report": () => viewFile(0),
  file: (key) => viewFile(Number(key)),
  check: checkInfo,
  history: () => {
    dialog.close();
    location.hash = "#history";
  },
  open: openRelease,
  latest: () => openRelease(2),
  tab: (key) => {
    tab = key;
    render();
    $(`[data-key="${key}"]`).focus({ preventScroll: true });
  },
  recheck: (_, btn) => {
    btn.disabled = true;
    return refresh(true);
  },
  export: (_, btn) => exportZip(btn),
  instructions: () =>
    saveBlob(
      new Blob([$(".caution").innerText], { type: "text/plain" }),
      "Refresh-instructions.txt",
    ),
  download: () =>
    saveBlob(
      new Blob(
        [
          JSON.stringify(
            {
              scope: "Recorded synthetic controls · local snapshot comparison",
              engine: data.engine,
              release,
              checks: data.checks,
              receipt_index_sha256: data.index,
            },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
      "Fornivo-release-" + number(release) + ".json",
    ),
};
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  if (btn && !btn.disabled) actions[btn.dataset.action]?.(btn.dataset.key, btn);
});
dialog.addEventListener("change", () => {
  if ($("#whole"))
    $("[data-action=export]").disabled = !(
      $("#whole").checked && $("#ack").checked
    );
});
dialog.addEventListener("click", (e) => {
  if (e.target === dialog && e.clientX < dialog.getBoundingClientRect().left)
    dialog.close();
});
window.addEventListener("hashchange", () => {
  dialog.close();
  tab = "files";
  window.scrollTo(0, 0);
  refresh();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
refresh();
