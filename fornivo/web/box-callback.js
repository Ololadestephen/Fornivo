// The callback and requesting tab must agree on a single unpredictable state.
export function authChannel(state) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(state))
    throw new Error("Invalid sign-in state.");
  return new BroadcastChannel("fornivo-box-" + state);
}

function completeSignIn() {
  const values = new URLSearchParams(location.search);
  history.replaceState(null, "", location.pathname);
  if (values.getAll("state").length !== 1) return;
  const state = values.get("state");
  if (!/^[A-Za-z0-9_-]{43}$/.test(state)) return;
  const channel = authChannel(state);
  const ok = !values.has("error") && values.getAll("code").length === 1;
  channel.postMessage({ state, code: ok ? values.get("code") : null });
  channel.close();
  window.close();
}

if (location.pathname === "/box/callback") completeSignIn();
