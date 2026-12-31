const byId = (id) => document.getElementById(id);
function showHistory(data, after, showFields) {
  const { rate3, rate4, replay } = data.cases;
  const source = "Inputs/Rates.xlsx";
  const selected = after ? rate4 : rate3;
  byId("before").setAttribute("aria-pressed", String(!after));
  byId("after").setAttribute("aria-pressed", String(after));
  byId("source-at-check").textContent =
    `Rates.xlsx in Box · Rate ${selected.source} at check time`;
  const impact = (
    (Number(rate4.refreshed) - Number(rate3.refreshed)) *
    1000
  ).toLocaleString("en-US");
  byId("change-decision").textContent = after
    ? "Hold the earlier quote. Its source is outdated."
    : "Current at the first check. Refresh required.";
  byId("change-note").textContent = after
    ? `The report stayed identical. The source changed from ${rate3.source} to ${rate4.source}, raising the refreshed total by $${impact}. The old ZIP still reproduced ${replay.refreshed} ($${replay.refreshed},000) offline. Its receipt cannot cover the new rate, so Fornivo checked a separate release.`
    : `At rate ${rate3.source}, the quote opened at $${rate3.opened},000 and refreshed to $${rate3.refreshed},000. The receipt covers this pair of workbooks.`;
  byId("review-new").hidden = !after;
  byId("inspect-replay").hidden = !after;

  const current = (sample) =>
    sample.files[source] === selected.files[source]
      ? "Current at check"
      : "Outdated";
  const fields = [
    ["Source rate", (sample) => sample.source],
    ["Saved", (sample) => sample.saved],
    ["On open", (sample) => sample.opened],
    ["After refresh", (sample) => sample.refreshed],
    ["Source status", current],
    [
      "Recipient",
      (sample) =>
        sample.status === "REFRESH_REQUIRED" ? "Refresh required" : "Unknown",
    ],
  ];
  const rows = byId("versions");
  rows.replaceChildren();
  for (const [index, [label, value]] of fields.entries()) {
    const row = rows.insertRow();
    const heading = document.createElement("th");
    heading.scope = "row";
    heading.textContent = label;
    row.append(heading);
    row.insertCell().textContent = value(rate3);
    if (after) row.insertCell().textContent = value(rate4);
    else if (index === 0) {
      const pending = row.insertCell();
      pending.rowSpan = fields.length;
      pending.textContent = "Not yet created";
    }
  }
  const hashes = [
    ["Unchanged Report.xlsx", rate3.files["Report.xlsx"]],
    ["Rate 3 source", rate3.files[source]],
    ["Earlier ZIP", rate3.zip],
  ];
  if (after)
    hashes.push(
      ["Rate 4 source", rate4.files[source]],
      ["Later ZIP", rate4.zip],
      ["Earlier ZIP replayed offline", replay.zip],
    );
  showFields(byId("version-hashes"), hashes);
}

export function checkHistory(data) {
  const { rate3, rate4, replay } = data.cases;
  const source = "Inputs/Rates.xlsx";
  if (
    rate3.source !== 3 ||
    rate4.source !== 4 ||
    rate3.refreshed !== "30" ||
    rate4.refreshed !== "40" ||
    rate4.status !== "REFRESH_REQUIRED" ||
    rate3.files["Report.xlsx"] !== rate4.files["Report.xlsx"] ||
    rate3.zip !== replay.zip ||
    !rate3.files[source] ||
    !rate4.files[source] ||
    rate3.files[source] === rate4.files[source] ||
    rate3.files[source] !== replay.files[source] ||
    rate3.refreshed !== replay.refreshed ||
    rate3.saved !== replay.saved ||
    rate3.opened !== replay.opened ||
    replay.status !== rate3.status ||
    rate3.source !== replay.source ||
    rate3.zip === rate4.zip ||
    data.connector_run.currentness_at_check !== "CURRENT" ||
    rate3.status !== "REFRESH_REQUIRED"
  )
    throw new Error();
}

export function setupHistory(data, select, showFields) {
  checkHistory(data);
  byId("before").onclick = () => showHistory(data, false, showFields);
  const showChange = () => showHistory(data, true, showFields);
  byId("after").onclick = showChange;
  byId("show-change").onclick = showChange;
  byId("inspect-replay").onclick = () => select("replay", false);
  showHistory(data, false, showFields);
  return () => showHistory(data, false, showFields);
}
