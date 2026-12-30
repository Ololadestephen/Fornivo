import { icon, sheet, esc, main } from "./shared.js";
const MiB = 1024 * 1024;

export function selection(files, pending) {
  if (!files.length || files.length > 2)
    throw new Error("Choose up to two XLSX files or a single ZIP.");
  const pair = pending && files.length === 1 ? [pending, ...files] : files;
  const zip = pair.length === 1 && /\.zip$/i.test(pair[0].name);
  if (!zip && pair.some((f) => !/\.xlsx$/i.test(f.name)))
    throw new Error(
      "Choose XLSX workbooks or a single ZIP containing the pair.",
    );
  const max = zip ? 16 * MiB + 65536 : 8 * MiB;
  if (pair.some((f) => !f.size || f.size > max))
    throw new Error("Each workbook must be nonempty and at most 8 MiB.");
  return pair;
}
async function send(pair) {
  const entries = pair.map(({ name, size }) => ({ name, size }));
  const response = await fetch("/api/upload", {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Fornivo-Files": encodeURIComponent(JSON.stringify(entries)),
    },
    body: new Blob(pair),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error);
  return value;
}

export function uploader(onReview) {
  const zone = main.querySelector("#drop");
  const input = zone.querySelector("input");
  const button = zone.querySelector("button");
  const status = zone.querySelector("[role=status]");
  const error = zone.querySelector("[role=alert]");
  const title = zone.querySelector("strong");
  const reset = main.querySelector("#reset-files");
  let pending = null,
    busy = false;
  async function accept(files) {
    if (busy || !files.length) return;
    busy = true;
    button.disabled = true;
    error.textContent = "";
    const prompt = status.textContent;
    status.textContent = "Checking files and workbook links…";
    try {
      const pair = selection(files, pending);
      const value = await send(pair);
      if (!zone.isConnected) return;
      if (!value.missing) return onReview(value);
      pending = pair[0];
      title.innerHTML = sheet(24) + " " + esc(value.missing.report);
      status.textContent =
        "This report needs " +
        value.missing.target +
        ". Choose that workbook to continue.";
      input.accept = ".xlsx";
      input.multiple = false;
      button.innerHTML = icon("upload") + "Choose source";
      reset.hidden = false;
      button.disabled = false;
      button.focus();
    } catch (e) {
      status.textContent = prompt;
      error.textContent = e.message;
    } finally {
      busy = false;
      button.disabled = false;
      input.value = "";
    }
  }
  button.addEventListener("click", () => input.click());
  input.addEventListener("change", () => accept([...input.files]));
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.classList.add("dragging");
  });
  zone.addEventListener("dragleave", (e) => {
    if (!zone.contains(e.relatedTarget)) zone.classList.remove("dragging");
  });
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("dragging");
    accept([...e.dataTransfer.files]);
  });
}
