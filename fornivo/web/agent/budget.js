import { assess, reviewAction } from "./assessment.js";
import { sha256 } from "../receipt.js";

const money = (value) => "$" + Number(value).toLocaleString("en-US");
const byId = (id) => document.getElementById(id);

export function budgetFinding(record, complete) {
  const { selection, result } = record;
  const [report, source] = selection.files;
  const [check] = selection.checks;
  const first = result.bundle.initial.cells[0];
  const last = result.bundle.full_update_calculate_all.cells[0];
  const alone = result.missing.initial.cells[0];
  if (
    report.name !== "Department.xlsx" ||
    source.name !== "Planning/Staffing.xlsx" ||
    check.sheet !== "Operations" ||
    check.cell !== "C6" ||
    check.formula !== "[1]Payroll!D8+10000" ||
    check.source_sheet !== "Payroll" ||
    check.source_cell !== "D8" ||
    result.missing.status !== "BLOCKED_MISSING_SOURCE" ||
    result.readiness !== "REFRESH REQUIRED" ||
    !result.engine.startsWith("LibreOffice ") ||
    check.saved !== "85000" ||
    check.source_value !== "82500" ||
    [first, alone, last].some(
      (c) =>
        c.error !== 0 ||
        c.formula !== "='Planning/Staffing.xlsx'#$Payroll.D8+10000" ||
        String(c.value) !== c.display,
    ) ||
    [first, alone].some(
      (c) => c.linked !== 75000 || c.value !== Number(check.saved),
    ) ||
    last.linked !== Number(check.source_value) ||
    last.value !== last.linked + 10000
  )
    throw new Error("Inconsistent local sample");
  const opened = money(first.value);
  if (!complete)
    return {
      ...reviewAction({ missing: source.name }),
      opened,
      refreshed: "Blocked",
      note: `${report.name} still displays ${opened}. Calc cannot refresh the budget without ${source.name}.`,
    };
  const advice = assess(record);
  return {
    ...advice,
    opened,
    refreshed: money(last.value),
    note: `Staffing rose from ${money(first.linked)} to ${money(last.linked)}. The fixed $10,000 allowance stayed the same. Confirm the ${money(last.value - first.value)} increase and refresh trusted links in Calc before sharing.`,
  };
}

async function sample(path) {
  const response = await fetch(path, {
    redirect: "error",
    credentials: "omit",
  });
  if (!response.ok) throw new Error();
  return response;
}

export async function loadBudget() {
  const picker = byId("budget-choice");
  if (!picker.disabled || picker.hasAttribute("aria-busy")) return;
  picker.setAttribute("aria-busy", "true");
  const message = byId("budget-status");
  try {
    const data = await (await sample("/budget.json")).json();
    const zip = await (await sample("/demo/budget.zip")).blob();
    if ((await sha256(zip)) !== data.selection.archive) throw new Error();
    const choices = [budgetFinding(data, false), budgetFinding(data, true)];
    const buttons = [...picker.querySelectorAll("button")];
    function showPackage(index) {
      const finding = choices[index];
      buttons.forEach((button, i) =>
        button.setAttribute("aria-pressed", String(index === i)),
      );
      byId("budget-action").textContent = finding.decision || finding.action;
      byId("budget-note").textContent = finding.note;
      byId("budget-open").textContent = finding.opened;
      byId("budget-after").textContent = finding.refreshed;
      byId("budget-files").textContent = index
        ? "Department.xlsx and Planning/Staffing.xlsx"
        : "Department.xlsx only";
      byId("budget-condition").textContent = index
        ? "Refresh required"
        : "Source missing";
    }
    buttons.forEach((button, i) => (button.onclick = () => showPackage(i)));
    byId("budget-engine").textContent =
      data.result.engine.split(" ").slice(0, 2).join(" ") +
      " · " +
      data.checked.slice(0, 10) +
      " UTC";
    byId("budget-download").href = URL.createObjectURL(zip);
    showPackage(0);
    message.hidden = true;
    byId("budget-body").hidden = false;
    picker.disabled = false;
  } catch {
    message.textContent =
      "Couldn’t confirm the budget evidence. Reload the page to try again.";
  } finally {
    picker.removeAttribute("aria-busy");
  }
}
