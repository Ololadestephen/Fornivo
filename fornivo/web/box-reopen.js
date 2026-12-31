import { client, authorize } from "./box-direct.js";
import { esc } from "./shared.js";

function bytes(value) {
  return new Blob([Uint8Array.from(atob(value), (c) => c.charCodeAt(0))]);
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
  function show(page, parents) {
    if (abort.signal.aborted) return;
    panel.innerHTML = `<p>Signed in as ${esc(page.account)}</p><strong>${esc(page.name)}</strong>`;
    function button(text, action, primary = false) {
      const b = document.createElement("button");
      b.textContent = text;
      b.className = primary ? "btn primary" : "jump";
      b.onclick = action;
      panel.append(b);
    }
    function browse(id, history, more = false) {
      work("Opening folder…", async () =>
        show(await request("read-folders", { id, more }), history),
      );
    }
    if (parents.length)
      button("Back to parent folder", () =>
        browse(parents.at(-1), parents.slice(0, -1)),
      );
    for (const item of page.folders)
      button(item.name, () => browse(item.id, [...parents, page.id]));
    if (page.more) button("More folders", () => browse(page.id, parents, true));
    if (page.selection) {
      const { files, approval } = page.selection;
      for (const file of files) {
        const row = document.createElement("p");
        row.textContent =
          file.name +
          " · Version " +
          file.version +
          " · " +
          file.size +
          " bytes";
        panel.append(row);
      }
      button(
        "Check these two files",
        () =>
          work("Checking both versions…", async () => {
            const result = await request("read-open", {}, approval);
            request = null;
            if (abort.signal.aborted) return;
            const zip = bytes(result.archive),
              receipt = bytes(result.receipt);
            dialog.close();
            receive({
              zip,
              receipt,
              folder: page.name,
              pins: files,
              revoked: result.revoked,
            });
          }),
        true,
      );
    } else {
      const tip = document.createElement("p");
      tip.textContent =
        "Choose a private release folder containing only the Fornivo ZIP, Verification.json and Recipient instructions.txt.";
      panel.append(tip);
    }
  }
  login.onclick = () => {
    popup = window.open("", "_blank", "popup,width=560,height=740");
    if (!popup) {
      status.textContent = "Allow the Box sign-in window and try again.";
      return;
    }
    popup.opener = null;
    work("Finish signing in with Box. Then return here.", async () => {
      const auth = await client("")("read-begin", {}, "browse");
      request = client(auth.ticket);
      if (abort.signal.aborted) return disconnect();
      if (new URL(auth.url).searchParams.get("scope") !== "root_readonly")
        throw new Error("Read-only sign-in unavailable.");
      const response = await authorize(popup, auth, abort.signal);
      popup.close();
      show(await request("read-connect", response), []);
    });
  };
}
