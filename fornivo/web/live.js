"use strict";
let session,
  release,
  folders = [],
  items = [],
  waiting = false,
  timer;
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
const setup =
  () => `<p>Create a <a class="link" target="_blank" rel="noreferrer" href="https://app.box.com/developers/console">Box OAuth 2.0 app ${icon("arrow", 15)}</a> with read access only. Register this redirect address.</p>
<code>${esc(session.callback)}</code><p>Enter the app credentials on this computer. They stay in server memory until you stop the workspace. Never enter your Box password here.</p>
<label>Client ID<input id="client" autocomplete="off" spellcheck="false"></label>
<label>Client secret<input id="secret" type="password" autocomplete="off"></label>${primary("connect", "Continue to Box")}`;
function drawer(title, body) {
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${title}</h2><button data-op="close" aria-label="Close" class="close">${icon("close")}</button></div><div class="dialog-body">${body}</div>`;
  dialog.showModal();
}
async function api(action, payload = {}) {
  const res = await fetch("/api/live", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...payload }),
  });
  if (res.headers.get("Content-Type") === "application/zip" && res.ok)
    return res.blob();
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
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
      `<p>See what opens for a recipient and what changes after a refresh. Package the original report and its source together.</p>
 ${primary("login", "Connect Box")}<div class="meta"><span>${icon("lock", 15)}Read-only access</span><span>${icon("shield", 15)}Private workspace</span></div>`,
    ) +
    `<section class="steps card">${[
      [
        "folder",
        "Choose a report",
        "Select a linked XLSX in Box. Review both files and their versions.",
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
 <p class="hint">Supports one relative XLSX link and simple numeric references. Both files are stored locally. Sending them to Fly requires separate approval.</p>`;
}
async function browse() {
  if (!folders.length)
    folders = [
      {
        id: session.folder,
        name: session.fixture ? "Synthetic Box folder" : "All files",
      },
    ];
  const folder = folders.at(-1);
  const result = await api("browse", { folder: folder.id });
  items = result.items.sort(
    (a, b) => b.type.localeCompare(a.type) || a.name.localeCompare(b.name),
  );
  main.innerHTML = `<div class="history-title"><div><h1>Choose a workbook</h1><p>Open a folder or select a linked XLSX to review its source.</p></div>${action("disconnect", "Disconnect Box")}</div>
 <section class="card picker"><div class="trail">${folders.map((f, i) => `<button data-op="back" data-index="${i}">${esc(f.name)}</button>`).join(icon("right", 15))}</div>
 ${items.map((x, i) => `<button class="pick" data-op="pick" data-index="${i}">${x.type === "folder" ? icon("folder", 26) : sheet(28)}<strong>${esc(x.name)}</strong><small>${x.type === "folder" ? "Folder" : "Version " + esc(x.version)}</small>${icon("right", 17)}</button>`).join("") || '<p class="hint">No folders or XLSX workbooks here.</p>'}</section>
 <p class="hint">Selecting a workbook saves the report and its linked source to local history. Only approve workbooks you can share in full.</p>`;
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
function show(r) {
  release = r;
  const m = r.manifest,
    current = r.current === "CURRENT",
    ready = Boolean(r.proof),
    refresh = r.ready === "REFRESH REQUIRED";
  const eligible = current && (ready ? r.scope : session.canRun);
  main.innerHTML = `<div class="report-head"><div class="report-title">${sheet(44)}<div><h1>${esc(m.report.path)}</h1><div class="crumbs">${badge(r.current, current)} ${ready ? "Verified versions" : "Dependency review"}</div></div></div><div class="actions">${ready ? action("receipt", "Save receipt") : ""}${action("recheck", icon("refresh", 16) + " Recheck Box")}</div></div>
 ${!current ? alertBox("These versions could not be confirmed as current. Historical evidence applies only to the versions shown. Select the report again to review current files.") : ""}
 ${session.failure && session.last === r.key ? alertBox(session.failure) : ""}
 ${ready ? result(r) : ""}
 <h2 class="subhead">${ready ? "ZIP contents" : "Review the two workbooks"}</h2>
 <section class="card">${[m.report, m.source].map((x, i) => `<details><summary class="pick">${sheet(30)}<strong>${esc(x.path)}</strong><small>${i ? "Linked source" : "Report"} · Version ${esc(x.version)}</small>${icon("down")}</summary><div class="pin">Box file ${esc(x.id)} · ${esc(x.size)} bytes<br>SHA-256 <code>${esc(x.sha256)}</code></div></details>`).join("")}
 ${m.checks.map((c) => `<div class="formula"><span class="fx">ƒx</span><code>${esc(c.sheet)}!${esc(c.cell)} = ${esc(c.formula)}</code><span>${esc(c.source_sheet)}!${esc(c.source_cell)} holds ${esc(c.source_value)}</span></div>`).join("")}</section>
 <section class="card consent"><h2>${ready ? "Recipient instructions" : "Independent verification"}</h2>
 ${ready ? `<p>Extract the entire ZIP and keep both files in place. Open the report in ${esc(r.proof.engine)}. ${refresh ? "Refresh the workbook links and recalculate before using the results. Stop if the update fails." : "The initial and refreshed values matched on the tested engine."}</p>` : "<p>Two clean Fly Sprites will check the report alone and the complete ZIP. Your files stay unchanged. Workers receive no Box credentials.</p>"}
 ${
   eligible
     ? `<label><input type="checkbox" id="whole">I approve both complete workbooks, including unrelated data, for ${ready ? "ZIP download" : "verification on Fly"}.</label>
 ${!ready ? '<label><input type="checkbox" id="terms">I approve up to $0.50 in existing Fly credits and cleanup of this run’s temporary Sprites. No upgrade.</label>' : refresh ? '<label><input type="checkbox" id="terms">I understand that recipients must refresh links to see the recalculated values.</label>' : ""}
 <button class="btn primary" id="confirm" data-op="${ready ? "download" : "verify"}" disabled>${icon(ready ? "download" : "shield")}${ready ? "Download ZIP" : "Run verification"}</button>`
     : `<p>${current && !ready ? "Start the workspace with a signed-in flyctl and --allow-one-run to enable a fresh check." : "Select the report again before continuing."}</p>${action("browse", "Choose workbook")}`
 }</section>`;
}
async function historyPage() {
  const { rows } = await api("history");
  main.innerHTML = `<div class="history-title"><div><h1>Release history</h1><p>Open a release to recheck its versions against Box.</p></div>${action("browse", "Choose workbook")}</div><section class="card">${rows.map((r) => `<button class="pick" data-op="open" data-key="${esc(r.key)}">${sheet(30)}<strong>${esc(r.name)}<small>${esc(new Date(r.at).toLocaleString())} · Source version ${esc(r.version)}</small></strong><small>${esc(r.ready)}</small>${icon("right", 17)}</button>`).join("") || '<p class="hint">Your reviewed workbooks will appear here.</p>'}</section>`;
}
async function route() {
  clearTimeout(timer);
  session = await api("status");
  const history = location.hash === "#history";
  $("#connection").textContent = session.fixture
    ? "Synthetic Box"
    : session.connected
      ? "Box connected"
      : "Private workspace";
  $("#work").setAttribute("aria-current", history ? "false" : "page");
  $("#history").setAttribute("aria-current", history ? "page" : "false");
  if (!session.connected) return home();
  if (session.busy) {
    main.innerHTML = card(
      "Verifying your release",
      `<p role="status">${esc(session.busy)}…</p><p>Keep the workspace server running. You can reopen this tab during the check.</p>`,
    );
    timer = setTimeout(() => handle("route"), 2500);
    return;
  }
  if (history) return historyPage();
  const key = location.hash.match(/^#check-([a-f0-9]{32})$/)?.[1];
  if (key) return show(await api("open", { key }));
  return browse();
}
function save(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function go(hash) {
  window.history.pushState(null, "", hash);
}
async function handle(op, el) {
  if (op === "close") return dialog.close();
  if (waiting) return;
  waiting = true;
  main.setAttribute("aria-busy", "true");
  try {
    if (op === "help")
      return drawer(
        "Private workspace",
        `<p>Box access is read-only. Choose a report with one relative XLSX source in its folder or below. Only numeric cells and direct external references with optional simple arithmetic are supported.</p><p>Files and verification records stay in a local ledger after disconnecting. Workers receive no Box tokens. Use a private computer.</p>${session?.connected && !session.busy ? action("disconnect", "Disconnect Box") : ""}`,
      );
    if (op === "login" && !session.configured)
      return drawer("Set up Box", setup());
    if (op === "login" || op === "connect") {
      const fields =
        op === "connect"
          ? {
              client: $("#client").value.trim(),
              secret: $("#secret").value.trim(),
            }
          : {};
      const { url } = await api("login", fields);
      dialog.close();
      dialog.innerHTML = "";
      location.assign(url);
      return;
    }
    if (op === "disconnect") {
      dialog.close();
      await api("disconnect");
      release = null;
      folders = [];
      items = [];
      go("#workspace");
    }
    if (op === "back") {
      folders.length = Number(el.dataset.index) + 1;
      return await browse();
    }
    if (op === "pick") {
      const x = items[Number(el.dataset.index)];
      if (x.type === "folder") {
        folders.push(x);
        return await browse();
      }
      main.innerHTML = card(
        "Reading workbooks",
        "<p>Checking file versions and following the relative link in Box…</p>",
      );
      const r = await api("review", { ...x, folder: folders.at(-1).id });
      go("#check-" + r.key);
      return show(r);
    }
    if (op === "open") go("#check-" + el.dataset.key);
    if (op === "browse") go("#workspace");
    if (op === "receipt")
      return save(
        new Blob([JSON.stringify(release, null, 2)], {
          type: "application/json",
        }),
        "Fornivo-private-receipt.json",
      );
    if (op === "verify" || op === "download") {
      const r = release,
        m = r.manifest,
        refresh = r.ready === "REFRESH REQUIRED";
      const body = {
        key: r.key,
        head: r.head,
        identity: r.identity,
        paths: [m.report.path, m.source.path],
        whole: $("#whole").checked,
      };
      el.disabled = true;
      el.textContent = "Checking Box versions…";
      if (op === "verify") {
        await api(op, { ...body, budget: 50, cleanup: $("#terms").checked });
      } else {
        const blob = await api(op, {
          ...body,
          archive: m.archive_sha256,
          proof: r.proofDigest,
          refresh: refresh && $("#terms").checked,
        });
        const hash = Array.from(
          new Uint8Array(
            await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()),
          ),
          (b) => b.toString(16).padStart(2, "0"),
        ).join("");
        if (hash !== m.archive_sha256)
          throw new Error("The download did not match the verified archive.");
        save(
          blob,
          refresh ? "Fornivo-refresh-required.zip" : "Fornivo-verified.zip",
        );
        el.textContent = "ZIP downloaded";
        return;
      }
    }
    await route();
  } catch (e) {
    dialog.close();
    main.innerHTML = `<section class="card empty"><h1>Couldn’t complete this step</h1><p role="alert">${esc(e.message)}</p><div class="actions">${action("route", "Try again")}${action("browse", "Workspace")}${session?.connected ? action("disconnect", "Disconnect Box") : ""}</div></section>`;
  } finally {
    waiting = false;
    main.removeAttribute("aria-busy");
  }
}
document.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-op]");
  if (btn) handle(btn.dataset.op, btn);
});
main.addEventListener("change", () => {
  if ($("#confirm"))
    $("#confirm").disabled =
      !$("#whole").checked || Boolean($("#terms") && !$("#terms").checked);
});
window.addEventListener("hashchange", () => handle("route"));
handle("route");
