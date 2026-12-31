import { esc } from "../shared.js";
import { workbookFacts, constraint, inquire, recoverySteps } from "./probes.js";

export async function requestAction(ticket, frame, send = fetch) {
  const response = await send("/api/investigate", {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(22000),
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Ticket": ticket,
      "X-Approve": "investigate-near",
    },
    body: JSON.stringify(frame),
  });
  if (!response.ok) throw Error("Plan unavailable");
  return response.json();
}

function inquiryFields(rows, ticket) {
  return `<summary>Check a client limit${ticket ? " or investigate with NEAR AI" : ""}</summary>
 <div class="goal"><label for="focus-cell">Which result matters?</label>
 <select id="focus-cell">${rows.map((c, i) => `<option value="${i}">${esc(c.sheet + "!" + c.cell)}</option>`).join("")}</select>
 <label for="ceiling">Approved maximum in workbook units (optional)</label>
 <input id="ceiling" inputmode="decimal" placeholder="For example, 30" maxlength="29" autocomplete="off">
 <p class="fine">This local check compares the numeric result after refresh. Check the units, especially for percentages and amounts in thousands.</p>
 <p id="constraint" role="status"></p>
 ${
   ticket
     ? `<label for="objective">What should I investigate?</label>
 <input id="objective" type="text" maxlength="160" autocomplete="off" placeholder="Did the supplier change the rate?">
 <p class="fine" id="scope-note">Optional. Send your goal, result category, available checks and findings such as “input changed” to NEAR AI. Keep private details out of the goal. The app omits files, cell names and amounts from AI requests. Uses up to three AI calls instead of the two AI questions. No extra verification attempt.</p>
 <button class="btn" id="investigate-ai" aria-describedby="scope-note" disabled>Investigate with NEAR AI</button>`
     : ""
 }
 </div><ol id="probe-log"></ol><p role="status" id="probe-status"></p><div id="recovery-note"></div>`;
}
function showRecovery($, focus, maximum, result) {
  const note = $("#recovery-note");
  const list = document.createElement("ol");
  for (const item of recoverySteps(focus, maximum, result.action)) {
    const row = document.createElement("li");
    row.textContent = item;
    list.append(row);
  }
  note.before(list);
  if (result.action === "stop") {
    note.textContent = result.note;
    return;
  }
  note.innerHTML =
    '<label for="recovery-text">Local draft · Review before sharing. Nothing sent.</label><textarea rows="5" id="recovery-text"></textarea>';
  $("#recovery-text").value = result.note;
}
export function mountInquiry(
  panel,
  questions,
  { receipt, baseline, assessment, ticket },
) {
  const $ = (selector) => panel.querySelector(selector);
  panel.innerHTML = inquiryFields(receipt.selection.checks, ticket);
  const select = $("#focus-cell"),
    limit = $("#ceiling"),
    goal = $("#objective"),
    button = $("#investigate-ai"),
    status = $("#probe-status");
  const facts = () =>
    workbookFacts(
      receipt,
      baseline,
      Number(select.value),
      assessment.changes.length,
    );
  const comment = $("#constraint");
  select.value = String(assessment.changes[0]?.index ?? 0);
  function refresh() {
    let valid = true;
    try {
      const bound = constraint(facts(), limit.value.trim());
      comment.textContent = bound?.detail || "";
      comment.className =
        bound && bound.outcome !== "within" ? "alert" : "fine";
    } catch (err) {
      valid = false;
      comment.textContent = err.message;
      comment.className = "alert";
    }
    if (button && !goal.disabled) {
      const size = new TextEncoder().encode(goal.value.trim()).length;
      button.disabled = !valid || !size || size > 160;
      status.textContent =
        size > 160 ? "Shorten the goal to 160 bytes or fewer." : "";
    }
  }
  select.onchange = limit.oninput = refresh;
  refresh();
  if (!ticket) return;
  goal.oninput = refresh;
  const ask = questions.querySelector("#ask-ai");
  ask.addEventListener("click", () => {
    const query = questions.querySelector("#query").value.trim();
    if (!query || new TextEncoder().encode(query).length > 320) return;
    goal.disabled = button.disabled = true;
    status.textContent =
      "AI questions selected for this check. You can still compare a limit locally.";
  });
  button.onclick = async () => {
    const focus = facts();
    const maximum = limit.value.trim(),
      objective = goal.value.trim();
    ask.disabled =
      select.disabled =
      limit.disabled =
      goal.disabled =
      button.disabled =
        true;
    questions.querySelector("#questions-left").textContent =
      "Investigation selected. Preset questions still work locally.";
    status.textContent = "Choosing a test for your goal…";
    try {
      const result = await inquire(
        focus,
        maximum,
        objective,
        (frame) => {
          if (!panel.isConnected) throw Error("Stopped");
          return requestAction(ticket, frame);
        },
        (step) => {
          const li = document.createElement("li");
          li.textContent = step.question + " " + step.detail;
          $("#probe-log").append(li);
          status.textContent = "Reviewing the finding…";
        },
      );
      status.textContent = result.title;
      showRecovery($, focus, maximum, result);
    } catch {
      status.textContent =
        "AI investigation stopped. Use the verified results and local questions. No automatic retry.";
      $("#probe-log").replaceChildren();
      select.disabled = limit.disabled = false;
    }
  };
}
