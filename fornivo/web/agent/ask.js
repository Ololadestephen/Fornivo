// The model selects topics only. All values, advice and consent controls stay local.
function adviceForTable(table) {
  const size = table.rows + " rows and " + table.columns + " columns";
  return {
    next:
      "Compare " +
      size +
      " against the source export. Check dates, missing entries and totals separately.",
    draft:
      "Please check the ZIP against its receipt. The " +
      table.format +
      " file had " +
      size +
      ". The check covers structure and byte preservation. Please confirm the contents before use.",
    impact:
      "The packaged table matches the original. Incorrect values can still appear in a well-formed table.",
  };
}

function adviceForWorkbook(receipt, assessment) {
  const { selection: s, result: r } = receipt;
  const i = assessment.changes[0]?.index ?? 0;
  const check = s.checks[i];
  const first = r.bundle.initial.cells[i],
    last = r.bundle.full_update_calculate_all.cells[i];
  const cell = check.sheet + "!" + check.cell,
    source = check.source_sheet + "!" + check.source_cell;
  const path = s.files[1].name;
  const amount =
    first.display === last.display
      ? cell + " showed " + last.display + " on open and after refresh."
      : cell +
        " opened at " +
        first.display +
        " and refreshed to " +
        last.display +
        ".";
  const hold = assessment.kind === "hold";
  const hidden = hold && first.display === last.display;
  const context = hidden
    ? "Identical displays can hide a change in the stored or linked numbers. Review the underlying values."
    : hold
      ? "A recipient relying on the opening value could use the wrong figure."
      : "These figures matched on the tested version of Calc. The source can still change later.";
  const steps = hold
    ? "Refresh trusted links in LibreOffice Calc before using these figures. If the values differ from the receipt, pause and contact me."
    : "Compare the displayed values with the receipt. If the source changes, request a new check.";
  const count = assessment.changes.length;
  const priority = assessment.groups?.[0];
  const basis =
    priority && count > 1
      ? " Start here because " +
        (priority.linkedChange ? "the linked value changed and " : "") +
        "this input feeds " +
        priority.cells.length +
        " of the " +
        count +
        " affected cells."
      : "";
  const scope =
    count > 1
      ? " Review all " + count + " affected cells listed in the receipt."
      : "";
  return {
    next: hold
      ? "Confirm " +
        source +
        " in " +
        path +
        " with its owner. Calc read " +
        last.linked +
        " there for " +
        cell +
        "." +
        basis +
        " If the input is wrong, correct the source separately and verify the pair again." +
        scope
      : "Confirm " +
        source +
        " in " +
        path +
        " is still current. If it is, approve the complete ZIP and share its receipt.",
    draft:
      "Please extract the ZIP with its folders intact. Keep " +
      path +
      " with " +
      s.files[0].name +
      ". " +
      steps +
      " In my check, " +
      amount +
      scope,
    impact: (assessment.changes[0]?.reason || amount) + " " + context + scope,
  };
}

export function explanations(receipt, assessment, prior) {
  const { selection: s, result: r } = receipt;
  const refresh = r.readiness === "REFRESH REQUIRED";
  const answers = {
    ...(s.table
      ? adviceForTable(s.table)
      : adviceForWorkbook(receipt, assessment)),

    recipient: s.table
      ? "Send the ZIP with its receipt. Ask the recipient to check the table contents separately."
      : "Send the complete ZIP and its receipt. Extract both files together, preserving their folders." +
        (refresh
          ? " Refresh trusted links in Calc before using the figures."
          : ""),
    versions:
      prior ||
      "This receipt covers the uploaded files only. Fornivo cannot see subsequent edits. Check the current files again if they changed.",
    privacy:
      "Export includes the entire files. Box is optional and requires separate approval. The verification workers have no Box access.",
    limits: s.table
      ? "Only the table structure and byte preservation were checked. The underlying data can still be wrong."
      : `These observations cover ${r.engine} and these file versions. Excel may differ. Confirm the source data separately.`,
    scope:
      "Ask about the verification, the recipient steps or the files that changed.",
  };
  if (!s.table) {
    answers.missing =
      "Without the source, Calc displayed the saved values but could not verify a refresh. Keep " +
      s.files[1].name +
      " alongside the report in its original location.";
    answers.cells = assessment.changes.length
      ? assessment.changes.map((c) => c.reason).join(" ")
      : "No changes were observed in the checked cells.";
  }
  return answers;
}

export function explain(topics, answers) {
  if (
    !Array.isArray(topics) ||
    topics.length < 1 ||
    topics.length > 3 ||
    new Set(topics).size !== topics.length ||
    (topics.length > 1 && topics.includes("scope")) ||
    (topics.includes("draft") &&
      (topics.at(-1) !== "draft" ||
        topics.slice(0, -1).some((t) => t !== "next" && t !== "impact"))) ||
    !topics.every((t) => typeof t === "string" && Object.hasOwn(answers, t))
  )
    return "";
  const steps =
    topics.length > 1 ? topics.filter((t) => t !== "draft") : topics;
  return steps.map((t) => answers[t]).join(" ");
}

export async function ask(ticket, query) {
  const response = await fetch("/api/ask", {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(22000),
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Ticket": ticket,
      "X-Approve": "ask-near",
    },
    body: query,
  });
  if (!response.ok) throw new Error();
  return response.json();
}

export function mountQuestions(panel, receipt, assessment, prior, ticket, run) {
  const answers = explanations(receipt, assessment, prior);
  panel.innerHTML = `<summary>Ask Fornivo</summary>
    <div class="quick"><button data-topic="next,impact,draft">Plan my review and draft a note</button><button data-topic="impact">What should I review?</button><button data-topic="next">What should I check next?</button><button data-topic="draft">Draft recipient note</button><button data-topic="recipient">How do I send it?</button><button data-topic="versions">What changed?</button></div>
    ${
      ticket
        ? `<p class="fine" id="model-notice">Optional AI sends your question and result category to NEAR AI. Keep sensitive details out. The model chooses review steps. This browser fills in details and drafts your note. Your files and cell values stay out of the request.</p>
    <div class="question"><input id="query" type="text" aria-label="Question about this result" aria-describedby="model-notice" maxlength="160" autocomplete="off" placeholder="Why does the total change?"><button class="btn" id="ask-ai">Ask with AI</button></div>
    <p class="fine" id="questions-left">Up to two questions within 15 minutes. No verification attempt used.</p>`
        : ""
    }
    <p role="status" id="reply"></p><div id="draft" hidden><label for="note-body">Recipient draft · Review before sharing</label><textarea id="note-body" rows="6"></textarea><button class="jump" id="select-note">Select note</button></div>`;
  const reply = panel.querySelector("#reply");
  const draft = panel.querySelector("#draft"),
    note = panel.querySelector("#note-body");
  panel.querySelector("#select-note").onclick = () => {
    note.focus();
    note.select();
  };
  let drafted = false;
  function present(topics, answer, label) {
    const writing = topics.at(-1) === "draft";
    draft.hidden = !writing;
    if (writing && !drafted) {
      note.value = answers.draft;
      drafted = true;
    }
    reply.textContent =
      label +
      " · " +
      (writing && topics.length === 1
        ? "Draft prepared in this tab. Nothing sent."
        : answer);
  }
  let turn = 0;
  panel.querySelectorAll("[data-topic]").forEach(
    (button) =>
      (button.onclick = () => {
        turn++;
        const topics = button.dataset.topic.split(",");
        present(topics, explain(topics, answers), "Local answer");
      }),
  );
  if (run?.draft) {
    present(["draft"], run.draft, "Local answer");
    panel.querySelector("summary").textContent =
      "Review recipient draft or ask Fornivo";
    if (run.goal === "handoff") panel.open = true;
  }
  if (!ticket) return;
  const input = panel.querySelector("#query"),
    send = panel.querySelector("#ask-ai"),
    left = panel.querySelector("#questions-left");
  if (run?.requested)
    left.textContent =
      "Planning requested. Up to one AI question left for this check.";
  send.onclick = async () => {
    const query = input.value.trim();
    if (!query || new TextEncoder().encode(query).length > 320) {
      reply.textContent = "Enter a short question.";
      return;
    }
    const current = ++turn;
    send.disabled = true;
    reply.textContent = "Finding the relevant checks…";
    let answer = "",
      topics = [];
    try {
      const result = await ask(ticket, query);
      topics = result.topics;
      answer = explain(topics, answers);
      send.disabled = result.remaining !== 1;
    } catch {
      send.disabled = true;
    }
    left.textContent = send.disabled
      ? "Use the local questions above for more detail."
      : "One AI question left for this check.";
    if (current !== turn) return;
    if (answer) present(topics, answer, "AI-selected explanation");
    else present(["impact"], answers.impact, "AI unavailable. Local answer");
  };
}
