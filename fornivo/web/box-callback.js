// Only the original tab has the matching private channel and release ticket.
const values = new URLSearchParams(location.search);
history.replaceState(null, "", location.pathname);
const state = values.get("state");
if (values.getAll("state").length === 1 && /^[A-Za-z0-9_-]{43}$/.test(state)) {
  const channel = new BroadcastChannel("fornivo-box-" + state);
  const ok = !values.has("error") && values.getAll("code").length === 1;
  channel.postMessage({ state, code: ok ? values.get("code") : null });
  channel.close();
  window.close();
}
