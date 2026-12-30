import { boxSave, sha256 } from "./box-save.js";
import { uploader } from "./upload.js";
import { $, icon, sheet, main, dialog, esc } from "./shared.js";
import { action, card, drawer, home, setup, displayRelease } from "./views.js";
let session,
  release,
  folders = [],
  items = [],
  waiting = false,
  timer;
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
function show(r) {
  release = r;
  displayRelease(r, session);
}
async function historyPage() {
  const { rows } = await api("history");
  main.innerHTML = `<div class="history-title"><div><h1>Release history</h1><p>${session.connected ? "Open a release to recheck its versions against Box." : "Open a release to compare it with the latest upload for that report."}</p></div>${action("browse", "Choose workbook")}</div><section class="card">${rows.map((r) => `<button class="pick" data-op="open" data-key="${esc(r.key)}">${sheet(30)}<strong>${esc(r.name)}<small>${esc(new Date(r.at).toLocaleString())} · ${session.connected ? "Source version " + esc(r.version) : "Source SHA-256 " + esc(r.version.slice(0, 10)) + "…"}</small></strong><small>${esc(r.ready)}</small>${icon("right", 17)}</button>`).join("") || '<p class="hint">Your reviewed workbooks will appear here.</p>'}</section>`;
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
  if (session.connected) return browse();
  home();
  uploader((r) => {
    go("#check-" + r.key);
    show(r);
  });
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
async function submit(op, el) {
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
  const zip = () =>
    api("download", {
      ...body,
      archive: m.archive_sha256,
      proof: r.proofDigest,
      refresh: refresh && $("#terms").checked,
    });
  if (op === "box") {
    boxSave(r.delivery, m.archive_sha256, async () => {
      if (
        release !== r ||
        !$("#whole")?.checked ||
        (refresh && !$("#terms")?.checked)
      )
        throw new Error(
          "Reopen the release and approve the exact files again.",
        );
      const data = await zip();
      $("#confirm").disabled = true;
      $("#to-box").disabled = true;
      return data;
    });
    return;
  }
  el.disabled = true;
  el.textContent = session.connected
    ? "Checking Box versions…"
    : "Rechecking uploaded files…";
  if (op === "verify") {
    await api(op, { ...body, budget: 50, cleanup: $("#terms").checked });
  } else {
    const blob = await zip();
    const hash = await sha256(blob);
    if (hash !== m.archive_sha256)
      throw new Error("The download did not match the verified archive.");
    save(
      blob,
      refresh ? "Fornivo-refresh-required.zip" : "Fornivo-verified.zip",
    );
    el.textContent = "ZIP downloaded";
    return;
  }
  await route();
}
async function login(op) {
  if (op === "login" && !session.configured)
    return drawer("Set up Box", setup(session));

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
async function handle(op, el) {
  if (op === "close") return dialog.close();
  if (waiting) return;
  waiting = true;
  main.setAttribute("aria-busy", "true");
  try {
    if (op === "help")
      return drawer(
        "Private workspace",
        `<p>Choose a report and its linked source, or a ZIP containing both in their original folders. If you select separate files, Fornivo places the source at the exact path named in the report. Only numeric cells and direct external references with optional simple arithmetic are supported.</p><p>Uploads stay in local history for this browser. Use a private computer. The app cannot see changes on disk until you upload again.</p>${session?.connected && !session.busy ? action("disconnect", "Disconnect Box") : ""}`,
      );
    if (op === "login" || op === "connect") return await login(op);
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
    if (op === "verify" || op === "download" || op === "box")
      return await submit(op, el);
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
  if ($("#to-box")) $("#to-box").disabled = $("#confirm").disabled;
});
for (const name of ["dragover", "drop"])
  document.addEventListener(name, (e) => {
    if (e.dataTransfer.types.includes("Files")) e.preventDefault();
  });
window.addEventListener("hashchange", () => handle("route"));
document.addEventListener("visibilitychange", () => {
  if (
    !document.hidden &&
    !$(".save-box[open]") &&
    location.hash.startsWith("#check-") &&
    !session?.busy
  )
    handle("route");
});
handle("route");
