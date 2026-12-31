import { sha256 } from "../receipt.js";

// Directory entries stay in the picker. Inspect only bounded, exact-basename
// candidates and never infer authority from folder order or modification time.
export async function locateSources(target, entries, known = new Set()) {
  if (entries.length > 500)
    throw new Error("Choose a smaller folder with at most 500 files.");
  const name = target.split("/").at(-1);
  const candidates = entries.filter((file) => file.name === name);
  if (candidates.length > 8)
    throw new Error("More than eight names match. Choose a narrower folder.");
  const found = [];
  for (const file of candidates) {
    const path =
      file.webkitRelativePath?.split("/").slice(1).join("/") || file.name;
    if (
      path.split("/").some((part) => !part || part === "." || part === "..") ||
      path.split("/").at(-1) !== name ||
      /[\\\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(path)
    )
      throw new Error("Choose ordinary, unambiguous folder names.");
    if (!file.size || file.size > 2097152)
      throw new Error(
        "A matching file is empty or larger than 2 MiB. Select the source directly.",
      );
    const hash = await sha256(file);
    found.push({
      path,
      file,
      hash,
      exact: path === target,
      known: known.has(hash),
    });
  }
  return found.sort(
    (a, b) => Number(b.exact) - Number(a.exact) || a.path.localeCompare(b.path),
  );
}

export function mountRecovery(panel, target, known, choose, task) {
  panel.innerHTML = `<input type="file" id="directory" webkitdirectory multiple hidden>
 <button id="search" class="jump">Find in a folder</button>
 <p class="fine">Search file names on this device. Only a source you confirm goes to Fly with the report.</p>
 <div role="status"></div>`;
  const picker = panel.querySelector("input");
  if (!("webkitdirectory" in picker)) {
    panel.hidden = true;
    return;
  }
  const output = panel.querySelector("div");
  panel.querySelector("button").onclick = () => picker.click();
  picker.onchange = () => {
    const entries = Array.from(picker.files);
    picker.value = "";
    output.replaceChildren();
    if (!entries.length) return;
    task("Comparing source paths and fingerprints…", async () => {
      const rows = await locateSources(target, entries, await known());
      output.textContent =
        rows.length === 0
          ? "No matching name in this folder. Choose another folder or add the source directly."
          : rows.length === 1
            ? "One candidate found. Confirm its version before review."
            : rows.length +
              " candidates found. Choose the version you intend to use.";
      for (const { file, path, hash, exact, known } of rows) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "candidate";
        const label = document.createElement("strong");
        label.textContent = path;
        const pin = document.createElement("small");
        pin.textContent =
          (exact ? "Exact path" : "Package as " + target) +
          (known ? " · Previously checked with this report" : "") +
          " · SHA-256 " +
          hash;
        button.append(label, pin, "Use for review");
        button.onclick = () => choose(file, hash, rows.length);
        output.append(button);
      }
    });
  };
}
