import { $ } from "./shared.js";
import { checkPair, sha256 } from "./receipt.js";
import { comparisonView, releaseView } from "./release-view.js";
import { reopenBox } from "./box-reopen.js";

const releases = [];
let pending = {},
  sample = null;
function render() {
  const full = releases.length === 2;
  $("#picker").hidden = full || !!sample;
  $("#sample").hidden =
    !!sample || !!releases.length || !!pending.zip || !!pending.json;
  $("#clear").hidden = !$("#sample").hidden;
  $("#practice").hidden = !sample;
  $("#swap").hidden = !full || !!sample;
  $("#choose-title").textContent = releases.length
    ? "Compare with another release"
    : "Start with a release";
  $("#results").innerHTML =
    (full ? comparisonView(...releases) : "") +
    releases.map(releaseView).join("");
  $("#results")
    .querySelectorAll("[data-remove]")
    .forEach(
      (button) =>
        (button.onclick = () => {
          releases.splice(Number(button.dataset.remove), 1);
          reset();
        }),
    );
}
function reset() {
  sample = null;
  pending = {};
  $("#pending").textContent =
    $("#problem").textContent =
    $("#notice").textContent =
      "";
  if (location.search) history.replaceState(null, "", location.pathname);
  render();
}
async function busy(fn) {
  $("#problem").textContent = $("#notice").textContent = "";
  $("main").inert = true;
  try {
    await fn();
  } catch (error) {
    $("#problem").textContent = error.message;
    pending = {};
    $("#pending").textContent = "";
  } finally {
    $("main").inert = false;
    render();
  }
}
async function add(zip, receipt, label, pins) {
  const result = await checkPair(zip, receipt);
  if (releases.length && !!releases[0].table !== !!result.table)
    throw new Error("Choose two workbook releases or two table releases.");
  releases.push({ ...result, label, pins, receiptHash: await sha256(receipt) });
  pending = {};
  $("#pending").textContent = "";
  $("#notice").textContent =
    releases.length === 1
      ? "Release A matches its receipt."
      : "Both releases match their own receipts.";
}

$("#clear").onclick = () => {
  releases.length = 0;
  reset();
};
$("#swap").onclick = () => {
  releases.reverse();
  render();
};
$("#local").onclick = () => $("#pair").click();
$("#pair").onchange = ({ target }) =>
  busy(async () => {
    const files = Array.from(target.files);
    target.value = "";
    if (files.length === 2) pending = {};
    for (const file of files) {
      const ext = file.name.split(".").pop().toLowerCase();
      if (!["zip", "json"].includes(ext) || pending[ext])
        throw new Error("Select one ZIP and one JSON receipt.");
      pending[ext] = file;
    }
    if (!pending.zip || !pending.json) {
      $("#pending").textContent =
        (pending.zip || pending.json).name +
        " selected. Now choose the " +
        (pending.zip ? "JSON receipt." : "ZIP.");
      return;
    }
    await add(pending.zip, pending.json, pending.zip.name);
  });
$("#cloud").onclick = () =>
  reopenBox($("dialog"), ({ zip, receipt, folder, pins, revoked }) =>
    busy(async () => {
      await add(zip, receipt, "Box / " + folder, pins);
      $("#notice").textContent += revoked
        ? " Box access revoked."
        : " Box did not confirm disconnection. Review your connected apps.";
    }),
  );

function sampleReceipt(data, r) {
  const [sheet, cell] = data.cell.split("!");
  return new Blob([
    JSON.stringify({
      checked: r.observed,
      result: "REFRESH REQUIRED",
      engine: data.engine,
      zip_sha256: r.zip,
      report_sha256: r.files["Report.xlsx"],
      source_sha256: r.files["Inputs/Rates.xlsx"],
      missing_source: data.cases.missing.status,
      cells: [
        {
          sheet,
          cell,
          saved: String(r.saved),
          source_value: String(r.source),
          on_open: r.opened,
          after_refresh: r.refreshed,
        },
      ],
    }),
  ]);
}
async function loadSamples() {
  const responses = await Promise.all(
    ["/demo.json", "/demo/rate3.zip", "/example.zip"].map((path) =>
      fetch(path, { redirect: "error" }),
    ),
  );
  if (!responses.every((r) => r.ok))
    throw new Error("The samples could not load. Try again.");
  const data = await responses[0].json();
  const earlier = sampleReceipt(data, data.cases.rate3);
  const later = sampleReceipt(data, data.cases.rate4);
  const zip = await responses[2].blob();
  await add(await responses[1].blob(), earlier, "Sample rate 3");
  await add(zip, later, "Sample rate 4");
  sample = { earlier, later, zip };
  $("#mix").textContent = "Try the wrong receipt";
}
$("#mix").onclick = () =>
  busy(async () => {
    const wrong = releases.length === 2;
    releases.splice(1);
    $("#mix").textContent = wrong
      ? "Restore the matching receipt"
      : "Try the wrong receipt";
    await add(
      sample.zip,
      wrong ? sample.earlier : sample.later,
      "Sample rate 4",
    );
  });
if (location.search === "?sample=1") busy(loadSamples);
