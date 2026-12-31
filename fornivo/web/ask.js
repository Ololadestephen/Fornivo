// The model selects topics only. All values, advice and consent controls stay local.
function explanations(receipt, assessment, prior) {
  const { selection: s, result: r } = receipt;
  const refresh = r.readiness === "REFRESH REQUIRED";
  const answers = {
    impact: assessment.reason,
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
    !topics.every((t) => typeof t === "string" && Object.hasOwn(answers, t))
  )
    return "";
  return topics.map((t) => answers[t]).join(" ");
}

async function ask(ticket, query) {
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

export function mountQuestions(panel, receipt, assessment, prior, ticket) {
  const answers = explanations(receipt, assessment, prior);
  panel.innerHTML = `<summary>Ask Fornivo</summary>
    <div class="quick"><button data-topic="impact">What should I review?</button><button data-topic="recipient">How do I send it?</button><button data-topic="versions">What changed?</button></div>
    ${
      ticket
        ? `<p class="fine" id="model-notice">Optional AI sends your question and result category to NEAR AI. Keep sensitive details out. The model selects relevant explanations. Your files and cell values stay out of the request.</p>
    <div class="question"><input id="query" type="text" aria-label="Question about this result" aria-describedby="model-notice" maxlength="160" autocomplete="off" placeholder="Why does the total change?"><button class="btn" id="ask-ai">Ask with AI</button></div>
    <p class="fine" id="questions-left">Up to two questions within 15 minutes. No verification attempt used.</p>`
        : ""
    }
    <p role="status" id="reply"></p>`;
  const reply = panel.querySelector("#reply");
  let turn = 0;
  panel.querySelectorAll("[data-topic]").forEach(
    (button) =>
      (button.onclick = () => {
        turn++;
        reply.textContent = "Local answer · " + answers[button.dataset.topic];
      }),
  );
  if (!ticket) return;
  const input = panel.querySelector("#query"),
    send = panel.querySelector("#ask-ai"),
    left = panel.querySelector("#questions-left");
  send.onclick = async () => {
    const query = input.value.trim();
    if (!query || new TextEncoder().encode(query).length > 320) {
      reply.textContent = "Enter a short question.";
      return;
    }
    const current = ++turn;
    send.disabled = true;
    reply.textContent = "Finding the relevant checks…";
    let answer = "";
    try {
      const result = await ask(ticket, query);
      answer = explain(result.topics, answers);
      send.disabled = result.remaining !== 1;
    } catch {
      send.disabled = true;
    }
    left.textContent = send.disabled
      ? "Use the local questions above for more detail."
      : "One AI question left for this check.";
    if (current === turn)
      reply.textContent = answer
        ? "AI-selected explanation · " + answer
        : "AI unavailable. Local answer · " + answers.impact;
  };
}
