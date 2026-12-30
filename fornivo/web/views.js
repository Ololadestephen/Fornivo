import { icon, sheet, main, dialog, esc } from "./shared.js";
const action = (op, title, kind = "") =>
  `<button class="btn ${kind}" data-op="${op}">${title}</button>`;
const primary = (op, title) =>
  action(op, title + " " + icon("arrow"), "primary");
const badge = (text, ok) =>
  `<span class="status ${ok ? "good" : "warn"}"><i></i>${esc(text)}</span>`;
const card = (title, body) =>
  `<section class="hero card"><div class="art"></div><div class="hero-content"><h1>${title}</h1>${body}</div></section>`;
const alertBox = (message) =>
  `<p class="alert" role="alert">${icon("info")} ${esc(message)}</p>`;
const setup = (
  session,
) => `<p>Create a <a class="link" target="_blank" rel="noreferrer" href="https://app.box.com/developers/console">Box OAuth 2.0 app ${icon("arrow", 15)}</a> with read access only. Register this redirect address.</p>
<code>${esc(session.callback)}</code><p>Enter the app credentials on this computer. They stay in server memory until you stop the workspace. Never enter your Box password here.</p>
<label>Client ID<input id="client" autocomplete="off" spellcheck="false"></label>
<label>Client secret<input id="secret" type="password" autocomplete="off"></label>${primary("connect", "Continue to Box")}`;
function drawer(title, body) {
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${title}</h2><button data-op="close" aria-label="Close" class="close">${icon("close")}</button></div><div class="dialog-body">${body}</div>`;
  dialog.showModal();
}
function home() {
  main.innerHTML =
    (location.hash === "#signin-failed"
      ? alertBox(
          "Box sign-in did not finish. Check the redirect address and app credentials, then try again.",
        )
      : "") +
    card(
      "Check a linked workbook",
      `<p>Upload a report to find its linked source and check what recipients will see.</p>
      <div id="drop">
        <input type="file" accept=".xlsx,.zip" multiple hidden aria-label="Select workbooks or ZIP">
        <strong>Drop your files here</strong>
        <span role="status">A linked XLSX, both workbooks, or one ZIP · 8 MiB per workbook</span>
        <span role="alert"></span>
        <button type="button" class="btn primary">${icon("upload", 19)} Choose files</button>
      </div>
      <div class="upload-tools"><span>${icon("lock", 15)} Files stay local until you approve verification.</span>
      <button id="reset-files" data-op="browse" hidden>Start over</button></div>`,
    ) +
    `<section class="steps card">${[
      [
        "folder",
        "Review files",
        "If a source is missing, choose the file named in the report.",
      ],
      [
        "calc",
        "Verify independently",
        "Compare saved values with two isolated LibreOffice checks.",
      ],
      [
        "download",
        "Download the ZIP",
        "Keep the folder structure and share the refresh instructions.",
      ],
    ]
      .map(([i, t, d]) => `<div><h2>${icon(i, 20)}${t}</h2><p>${d}</p></div>`)
      .join("")}</section>
 <p class="hint">Complete workbook pairs are saved in local history. <button class="box-link" data-op="login">Use Box instead</button></p>`;
}
function result(r) {
  const p = r.proof,
    m = r.manifest;
  return `<section class="hero card"><div class="art"></div><div class="hero-content"><h2>${icon("calc", 22)}${esc(r.ready)}</h2>
 ${m.checks
   .map(
     (c, i) =>
       `<p>${esc(c.sheet)}!${esc(c.cell)}</p><div class="values">${[
         ["Saved", c.saved],
         ["On open", p.bundle.initial.cells[i].display],
         ["Refreshed", p.bundle.full_update_calculate_all.cells[i].display],
       ]
         .map(
           ([t, v]) => `<div><span>${t}</span><strong>${esc(v)}</strong></div>`,
         )
         .join(`<span class="connector">${icon("arrow")}</span>`)}</div>`,
   )
   .join("")}
 <div class="meta"><span>${icon("chip", 15)}${esc(p.engine)}</span><span>${icon("shield", 15)}Missing source blocked</span></div>
 </div></section>`;
}
export function displayRelease(r, session) {
  const m = r.manifest,
    current = r.current === "CURRENT",
    ready = Boolean(r.proof),
    refresh = r.ready === "REFRESH REQUIRED";
  const direct = m.root === "upload";
  const latest = direct && current ? "Latest upload" : r.current;
  const hint = direct
    ? "<p class='upload-note'>Compared with the latest upload for this report path. Upload both files again to check changes on your computer.</p>"
    : "";
  const eligible = current && (ready ? r.scope : session.canRun);
  main.innerHTML = `<div class="report-head"><div class="report-title">${sheet(44)}<div><h1>${esc(m.report.path)}</h1><div class="crumbs">${badge(latest, current)} ${ready ? "Verified versions" : "Dependency review"}</div></div></div><div class="actions">${ready ? action("receipt", "Save receipt") : ""}${action("recheck", icon("refresh", 16) + (direct ? " Recheck upload" : " Recheck Box"))}</div></div>
 ${hint}
 ${!current ? alertBox("These versions could not be confirmed as current. Historical evidence applies only to the versions shown. Select the report again to review current files.") : ""}
 ${session.failure && session.last === r.key ? alertBox(session.failure) : ""}
 ${ready ? result(r) : ""}
 <h2 class="subhead">${ready ? "ZIP contents" : "Review the two workbooks"}</h2>
 <section class="card">${[m.report, m.source].map((x, i) => `<details><summary class="pick">${sheet(30)}<strong>${esc(x.path)}</strong><small>${i ? "Linked source" : "Report"} · ${direct ? "SHA-256 " + esc(x.sha256.slice(0, 10)) + "…" : "Version " + esc(x.version)}</small>${icon("down")}</summary><div class="pin">${direct ? "Uploaded file" : "Box file " + esc(x.id)} · ${esc(x.size)} bytes<br>SHA-256 <code>${esc(x.sha256)}</code></div></details>`).join("")}
 ${m.checks.map((c) => `<div class="formula"><span class="fx">ƒx</span><code>${esc(c.sheet)}!${esc(c.cell)} = ${esc(c.formula)}</code><span>${esc(c.source_sheet)}!${esc(c.source_cell)} holds ${esc(c.source_value)}</span></div>`).join("")}</section>
 <section class="card consent"><h2>${ready ? "Recipient instructions" : "Independent verification"}</h2>
 ${ready ? `<p>Extract the entire ZIP and keep both files in place. Open the report in ${esc(r.proof.engine)}. ${refresh ? "Refresh the workbook links and recalculate before using the results. Stop if the update fails." : "The initial and refreshed values matched on the tested engine."}</p>` : "<p>Two clean Fly Sprites will check the report alone and the complete ZIP. Your original files stay unchanged.</p>"}
 ${
   eligible
     ? `<label><input type="checkbox" id="whole">I approve both complete workbooks, including unrelated data, for ${ready ? "export" : "verification on Fly"}.</label>
 ${!ready ? '<label><input type="checkbox" id="terms">I approve up to $0.50 in existing Fly credits and cleanup of this run’s temporary Sprites. No upgrade.</label>' : refresh ? '<label><input type="checkbox" id="terms">I understand that recipients must refresh links to see the recalculated values.</label>' : ""}
 <button class="btn primary" id="confirm" data-op="${ready ? "download" : "verify"}" disabled>${icon(ready ? "download" : "shield")}${ready ? "Download ZIP" : "Run verification"}</button>${ready && r.delivery ? '<button class="btn" id="to-box" data-op="box" disabled>Save to Box</button>' : ""}`
     : `<p>${current && !ready ? "Start the workspace with a signed-in flyctl and --allow-one-run to enable a fresh check." : "Select the report again before continuing."}</p>${action("browse", "Choose workbook")}`
 }</section>`;
}

export { action, card, drawer, home, setup };
