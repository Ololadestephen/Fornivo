// File System Access runs only on the visitor's device. A successful local
// readback cannot establish whether Box Drive has finished syncing.
import { esc } from "./shared.js";

const guide = "Recipient instructions.txt";
const receipt = "Verification.json";

export async function sha256(blob) {
  const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function outputs(delivery, archive) {
  const summary = JSON.parse(delivery.receipt);
  const names = {
    "REFRESH REQUIRED": "Fornivo-refresh-required.zip",
    "VERIFIED ON TESTED ENGINE": "Fornivo-verified.zip",
    "STRUCTURE VERIFIED": "Fornivo-table.zip",
  };
  if (
    !Object.hasOwn(names, summary.result) ||
    delivery.filename !== names[summary.result] ||
    summary.zip_sha256 !== delivery.archive ||
    !delivery.guide.includes(delivery.archive)
  )
    throw new Error("Release details changed. Reopen the verified result.");
  return [
    [guide, new Blob([delivery.guide], { type: "text/plain" })],
    [receipt, new Blob([delivery.receipt], { type: "application/json" })],
    [delivery.filename, archive],
  ];
}

async function newFolder(parent, name) {
  try {
    await parent.getDirectoryHandle(name);
    throw new Error(
      "This release folder exists. Choose a different destination.",
    );
  } catch (error) {
    if (error.name !== "NotFoundError") throw error;
  }
  return parent.getDirectoryHandle(name, { create: true });
}

async function writeNew(folder, name, blob) {
  try {
    await folder.getFileHandle(name);
    throw new Error("File already exists.");
  } catch (error) {
    if (error.name !== "NotFoundError") throw error;
  }
  const handle = await folder.getFileHandle(name, { create: true });
  if ((await handle.getFile()).size !== 0)
    throw new Error("Destination changed.");
  const writer = await handle.createWritable({ mode: "exclusive" });
  try {
    await writer.write(blob);
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
  if ((await sha256(await handle.getFile())) !== (await sha256(blob)))
    throw new Error("Readback failed.");
}

export async function saveFolder(parent, name, delivery, archive) {
  if ((await sha256(archive)) !== delivery.archive)
    throw new Error("ZIP mismatch. Nothing was saved.");
  const files = outputs(delivery, archive);
  const target = await newFolder(parent, name);
  try {
    // Write the ZIP last so an interrupted transfer does not look complete.
    for (const [path, blob] of files) await writeNew(target, path, blob);
  } catch {
    throw new Error(
      "Save incomplete. Do not use this folder. Some files may remain. Choose another folder to retry.",
    );
  }
}

function manualDownloads(
  container,
  { files, delivery, fetchApprovedZip, run, urls },
) {
  for (const [file, blob] of files) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "jump";
    button.textContent = file;
    button.onclick = () =>
      run(async () => {
        const data = blob || (await fetchApprovedZip());
        if (!blob && (await sha256(data)) !== delivery.archive)
          throw new Error("ZIP mismatch. Download stopped.");
        const a = document.createElement("a");
        a.href = URL.createObjectURL(data);
        urls.push(a.href);
        a.download = file;
        a.click();
      });
    container.append(button);
  }
}

function saveActions(dialog, status) {
  let busy = false;
  dialog.oncancel = (e) => {
    if (busy) e.preventDefault();
  };

  return async function run(fn) {
    if (busy) return;
    busy = true;
    dialog.inert = true;
    status.textContent = "";
    try {
      await fn();
    } catch (error) {
      status.textContent =
        error.name === "AbortError"
          ? "Selection cancelled."
          : error instanceof DOMException
            ? "Couldn’t access that folder. Choose a writable folder or use the web option."
            : error.message;
    } finally {
      busy = false;
      dialog.inert = false;
    }
  };
}

export function boxSave(delivery, expected, fetchApprovedZip, direct = null) {
  if (delivery.archive !== expected)
    throw new Error("This receipt is for a different ZIP.");
  const files = outputs(delivery, null);
  const dialog = document.createElement("dialog");
  dialog.className = "save-box";
  dialog.setAttribute("aria-labelledby", "save-title");
  const picker = typeof window.showDirectoryPicker === "function";
  const name = "Fornivo " + expected.slice(0, 10) + " " + crypto.randomUUID();
  dialog.innerHTML = `<h2 id="save-title">Save to Box</h2>
    <p>${direct ? "Save these three files in a new private folder in your Box account." : "Choose a private folder in Box Drive on this device. Anyone with access to that folder may see all the originals and checked values."}</p>
    <ul>${files.map(([file]) => `<li>${esc(file)}</li>`).join("")}</ul>
    <details><summary>Review the receipt and instructions</summary>
    <pre>${esc(delivery.receipt)}</pre><pre>${esc(delivery.guide)}</pre></details>
    <section class="direct"></section>
    ${direct ? '<details class="drive"><summary>Other ways to save</summary>' : ""}
    <p class="destination"></p>
    <p role="status"></p>
    <div class="actions">
    ${picker ? '<button type="button" class="btn primary" data-pick>Choose Box Drive folder</button>' : ""}
    <button type="button" class="btn primary" data-write hidden>Save 3 files</button>
    <button type="button" class="btn" data-close>Cancel</button></div>
    <details class="manual" ${picker ? "" : "open"}><summary>Using Box on the web?</summary>
    <p>Download these three files, then upload them together to a new private folder in Box. This option saves to your device only.</p>
    <div class="links"></div></details>${direct ? "</details>" : ""}`;
  document.body.append(dialog);
  const find = (selector) => dialog.querySelector(selector);
  const status = find('[role="status"]'),
    destination = find(".destination"),
    write = find("[data-write]"),
    pick = find("[data-pick]"),
    close = find("[data-close]");
  let target;
  const urls = [];
  dialog.onclose = () => {
    urls.forEach((url) => URL.revokeObjectURL(url));
    dialog.remove();
  };
  close.onclick = () => dialog.close();
  const run = saveActions(dialog, status);
  if (pick)
    pick.onclick = () =>
      run(async () => {
        target = null;
        write.hidden = true;
        destination.textContent = "";
        target = await window.showDirectoryPicker({ mode: "readwrite" });
        destination.textContent = `New folder in ${target.name} / ${name}. Confirm this location is in Box Drive.`;
        write.hidden = false;
        pick.classList.remove("primary");
        pick.textContent = "Change folder";
      });
  write.onclick = () =>
    run(async () => {
      if (!target) return;
      status.textContent = "Checking the ZIP and saving the release…";
      await saveFolder(target, name, delivery, await fetchApprovedZip());
      write.hidden = true;
      pick.hidden = true;
      find(".manual").hidden = true;
      close.textContent = "Done";
      status.textContent =
        "All three files matched on this device. Check Box Drive sync before sharing. Cloud upload has not been confirmed.";
    });
  manualDownloads(find(".links"), {
    files,
    delivery,
    fetchApprovedZip,
    run,
    urls,
  });
  if (direct) direct(dialog, delivery, fetchApprovedZip);
  dialog.showModal();
}
