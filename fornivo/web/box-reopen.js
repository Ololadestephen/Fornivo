import { client, authorize, folderOptions } from "./box-direct.js";
import { esc } from "./shared.js";

function bytes(value) {
  return new Blob([Uint8Array.from(atob(value), (c) => c.charCodeAt(0))]);
}
function confirmVersions(panel, page, openPair) {
  if (!page.selection) {
    const tip = document.createElement("p");
    tip.textContent =
      "Choose a private release folder containing only the Fornivo ZIP, Verification.json and Recipient instructions.txt.";
    panel.append(tip);
    return;
  }
  for (const file of page.selection.files) {
    const row = document.createElement("p");
    row.textContent = `${file.name} · Version ${file.version} · ${file.size} bytes`;
    panel.append(row);
  }
  const button = document.createElement("button");
  button.className = "btn primary";
  button.textContent = "Check these two files";
  button.onclick = () => openPair(page);
  panel.append(button);
}

export function reopenBox(dialog, receive) {
  const panel = dialog.querySelector("#folders");
  const status = dialog.querySelector('[role="status"]');
  const login = dialog.querySelector("#connect");
  const abort = new AbortController();
  let popup, request;
  function disconnect() {
    popup?.close();
    if (request) request("read-cancel", {}).catch(() => {});
    request = null;
  }
  dialog.onclose = () => {
    abort.abort();
    disconnect();
  };
  dialog.querySelector("#cancel").onclick = () => dialog.close();
  panel.replaceChildren();
  status.textContent = "";
  login.hidden = false;
  dialog.showModal();

  async function work(message, action) {
    status.textContent = message;
    login.hidden = true;
    panel.inert = true;
    try {
      await action();
      status.textContent = "";
    } catch (error) {
      disconnect();
      panel.replaceChildren();
      login.hidden = false;
      status.textContent = error.message;
    } finally {
      panel.inert = false;
    }
  }
  function openPair(page) {
    work("Checking both versions…", async () => {
      const { files, approval } = page.selection;
      const result = await request("read-open", {}, approval);
      request = null;
      if (abort.signal.aborted) return;
      dialog.close();
      receive({
        zip: bytes(result.archive),
        receipt: bytes(result.receipt),
        folder: page.name,
        pins: files,
        revoked: result.revoked,
      });
    });
  }
  function showFolder(page, parents) {
    if (abort.signal.aborted) return;
    panel.innerHTML = `<p>Signed in as ${esc(page.account)}</p><strong>${esc(page.name)}</strong>`;
    folderOptions(panel, page, parents, (id, history, more = false) => {
      work("Opening folder…", async () =>
        showFolder(await request("read-folders", { id, more }), history),
      );
    });
    confirmVersions(panel, page, openPair);
  }
  login.onclick = () => {
    popup = window.open("", "_blank", "popup,width=560,height=740");
    if (!popup) {
      status.textContent = "Allow the Box sign-in window and try again.";
      return;
    }
    popup.opener = null;
    work(
      "Finish signing in with Box in this browser. Then return here.",
      async () => {
        const auth = await client("start")("read-begin", {}, "browse-download");
        request = client(auth.ticket);
        if (abort.signal.aborted) return disconnect();
        if (new URL(auth.url).searchParams.get("scope") !== "root_readwrite")
          throw new Error("Unexpected Box permission. Reload and try again.");
        const response = await authorize(popup, auth, abort.signal);
        popup.close();
        showFolder(await request("read-connect", response), []);
      },
    );
  };
}
