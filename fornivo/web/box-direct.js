import { authChannel } from "./box-callback.js";

export function client(ticket) {
  return async (action, data, approval = "") => {
    const response = await fetch("/api/box/" + action, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Ticket": ticket,
        "X-Approve": approval,
      },
      body: data instanceof Blob ? data : JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(
        result.error || "Box unavailable. Try downloading instead.",
      );
    return result;
  };
}

export function authorize(popup, auth, signal) {
  const url = new URL(auth.url);
  if (
    url.origin !== "https://account.box.com" ||
    url.pathname !== "/api/oauth2/authorize" ||
    url.searchParams.get("state") !== auth.state
  )
    throw new Error("Unexpected sign-in page.");
  return new Promise((resolve, reject) => {
    const channel = authChannel(auth.state);
    const finish = (data) => {
      clearTimeout(timer);
      channel.close();
      signal.removeEventListener("abort", cancel);
      if (!data?.code)
        reject(new Error("Sign-in cancelled or expired. Try again."));
      else resolve(data);
    };
    const cancel = () => finish(null);
    const timer = setTimeout(cancel, 240000);
    signal.addEventListener("abort", cancel, { once: true });
    channel.onmessage = ({ data }) => {
      if (data?.state === auth.state) finish(data);
    };
    popup.location.replace(url.href);
  });
}

export function folderOptions(list, page, history, browse) {
  function option(label, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "jump";
    button.textContent = label;
    button.onclick = action;
    list.append(button);
  }
  if (history.length)
    option("Back to parent folder", () =>
      browse(history.at(-1), history.slice(0, -1)),
    );
  for (const folder of page.folders)
    option(folder.name, () => browse(folder.id, [...history, page.id]));
  if (page.more) option("More folders", () => browse(page.id, history, true));
}

function picker(panel, page, history, browse, confirmSave) {
  panel.innerHTML =
    '<p>Signed in as <strong></strong></p><p class="destination"></p><div class="folders"></div><div class="actions"><button class="btn primary" data-confirm>Save 3 files here</button></div>';
  panel.querySelector("strong").textContent = page.account;
  panel.querySelector(".destination").textContent =
    "New private folder in " + page.name + " / " + page.release;
  const list = panel.querySelector(".folders");
  folderOptions(list, page, history, browse);
  panel.querySelector("[data-confirm]").onclick = () => confirmSave(page);
}

function success(panel, result) {
  if (
    !/^[0-9]{1,32}$/.test(result.folder) ||
    Object.keys(result.files).length !== 3
  )
    throw new Error("Box confirmation was incomplete. Check your account.");
  panel.innerHTML =
    '<p role="status">Saved to Box. Box confirmed all three files.</p><div class="actions"><a class="btn primary" target="_blank" rel="noopener noreferrer">Open in Box</a></div>';
  panel.querySelector("a").href = "https://app.box.com/folder/" + result.folder;
  if (!result.revoked) {
    const notice = document.createElement("p");
    notice.textContent =
      "Fornivo discarded the session. Box did not confirm disconnection. Review your connected apps in Box.";
    panel.append(notice);
  }
}

function controls(dialog) {
  const area = dialog.querySelector(".direct");
  area.innerHTML =
    '<div class="panel"></div><p role="status"></p><button type="button" class="jump" data-exit>Cancel</button>';
  return {
    panel: area.querySelector(".panel"),
    status: area.querySelector('[role="status"]'),
    exit: area.querySelector("[data-exit]"),
    other: dialog.querySelector(".drive"),
  };
}

export function directBox(ticket, refresh) {
  return (dialog, delivery, fetchApprovedZip) => {
    const { panel, status, exit, other } = controls(dialog);
    const request = client(ticket);
    const abort = new AbortController();
    let popup,
      session = false,
      writing = false;
    function cancel() {
      abort.abort();
      popup?.close();
      if (session) request("cancel", {}).catch(() => {});
    }
    dialog.addEventListener("close", cancel, { once: true });
    dialog.addEventListener("cancel", (e) => {
      if (writing) e.preventDefault();
    });
    exit.onclick = () => dialog.close();

    async function work(message, fn) {
      status.textContent = message;
      panel.inert = true;
      other.hidden = true;
      try {
        await fn();
        status.textContent = "";
      } catch (error) {
        status.textContent = error.message;
        other.hidden = false;
      } finally {
        panel.inert = false;
      }
    }
    function saveRelease(page) {
      writing = true;
      exit.disabled = true;
      panel.querySelector("[data-confirm]").disabled = true;
      work("Checking the ZIP and saving three files…", async () => {
        const archive = await fetchApprovedZip();
        const result = await request(
          "save",
          archive,
          "save:" + page.id + ":" + page.release,
        );
        session = false;
        success(panel, result);
      }).finally(() => {
        writing = false;
        exit.disabled = false;
        exit.textContent = "Close";
      });
    }
    function browse(id, history, more = false) {
      work("Opening folder…", async () => {
        const page = await request("folders", { id, more });
        picker(panel, page, history, browse, saveRelease);
      });
    }
    panel.innerHTML =
      '<p>Box asks for read and write access. Fornivo uses it for this save only. Choose a private folder after signing in.</p><div class="actions"><button class="btn primary" data-login>Sign in to Box</button></div>';
    panel.querySelector("[data-login]").onclick = () => {
      popup = window.open("", "_blank", "popup,width=560,height=740");
      if (!popup) {
        status.textContent = "Allow the Box sign-in window and try again.";
        return;
      }
      popup.opener = null;
      work("Finish signing in with Box. Then return here.", async () => {
        try {
          const auth = await request(
            "begin",
            delivery,
            refresh ? "export-refresh" : "export",
          );
          session = true;
          if (abort.signal.aborted) return cancel();
          const response = await authorize(popup, auth, abort.signal);
          const page = await request("connect", response);
          picker(panel, page, [], browse, saveRelease);
        } finally {
          popup.close();
        }
      });
    };
  };
}
