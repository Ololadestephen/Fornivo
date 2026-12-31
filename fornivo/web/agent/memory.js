import { historyAdvice, reviewAction, sameSelection } from "./assessment.js";

import { journal, summarize, stored, fingerprint } from "./journal.js";

const KEY = "fornivo.checks.v1";
const LIMIT = 5;
function find(items, s) {
  return (
    items.find((p) => sameSelection(p, s)) ??
    items.find(
      (p) =>
        !s.table &&
        !p.table &&
        s.files[0].sha256 === p.files[0].sha256 &&
        s.files[1].sha256 !== p.files[1].sha256,
    ) ??
    items.find(
      (p) =>
        !!s.table === !!p.table &&
        p.files[0].name &&
        s.files[0].name === p.files[0].name,
    )
  );
}

export function releaseMemory(storage = () => window.localStorage) {
  return new ReleaseMemory(storage);
}

class ReleaseMemory {
  #recent = [];
  #storage;
  problem = "";
  constructor(storage) {
    this.#storage = storage;
  }
  read() {
    try {
      return stored(this.#storage(), KEY, LIMIT);
    } catch {
      this.problem =
        "Device history is unavailable. You can clear it or keep checking in this tab.";
      return null;
    }
  }
  get size() {
    return this.#recent.length;
  }
  get enabled() {
    return this.read() !== null;
  }
  get detailed() {
    try {
      return this.enabled && journal(this.#storage()).enabled;
    } catch {
      return false;
    }
  }
  setDetailed(enabled) {
    try {
      journal(this.#storage()).set(enabled && this.enabled);
      this.problem = "";
    } catch {
      this.problem =
        "Couldn’t update saved observations. Check this site’s storage settings.";
    }
  }
  setEnabled(enabled) {
    try {
      if (enabled) {
        if (this.read() === null) this.#storage().setItem(KEY, "[]");
      } else {
        this.#storage().removeItem(KEY);
        journal(this.#storage()).set(false);
      }
      this.problem = "";
    } catch {
      this.problem = enabled
        ? "Couldn’t enable device history."
        : "Couldn’t clear device history. Clear this site’s data in your browser.";
    }
  }
  clear() {
    this.#recent.length = 0;
    this.setEnabled(false);
  }
  sources(reportHash) {
    return new Set(
      this.#recent
        .concat(this.read() ?? [])
        .filter((p) => !p.table && p.files[0].sha256 === reportHash)
        .map((p) => p.files[1].sha256),
    );
  }
  prior(s) {
    // Prefer exact bytes over a changed source or a filename match.
    // For ties keep the richer receipt from this tab.
    const p = find(this.#recent.concat(this.read() ?? []), s);
    const advice = reviewAction({ previous: p, current: s });
    const exact = advice.kind === "reuse";
    let message = p ? historyAdvice(p, s) : "";
    if (p?.date) {
      if (exact)
        message =
          "The fingerprints match a previous check. Use your saved ZIP and receipt to check that release, or verify again for a fresh result.";
      message = "Device history · " + p.date + ". " + message;
    }
    let baseline;
    if (p && (exact || advice.kind === "recheck")) {
      try {
        baseline = p.receipt
          ? summarize(p.receipt)
          : journal(this.#storage()).lookup(p);
      } catch {
        this.problem =
          "Saved observations are unavailable. Use the original receipt.";
      }
    }
    return {
      ...advice,
      message,
      baseline,
      pin: p,
      receipt: exact ? p?.receipt : undefined,
    };
  }
  remember(s, receipt) {
    const index = this.#recent.findIndex((p) => sameSelection(p, s));
    if (index >= 0) this.#recent.splice(index, 1);
    this.#recent.unshift({
      archive: s.archive,
      table: !!s.table,
      receipt,
      files: s.files.map(({ name, sha256 }) => ({ name, sha256 })),
      checks: s.checks?.map(({ sheet, cell, source_value }) => ({
        sheet,
        cell,
        source_value,
      })),
    });
    this.#recent.length = Math.min(LIMIT, this.#recent.length);
    if (!receipt) return;
    const list = this.read();
    if (list === null) return;
    try {
      const row = fingerprint(s, receipt.checked);
      const pins = [row, ...list.filter((p) => !sameSelection(p, row))].slice(
        0,
        LIMIT,
      );
      this.#storage().setItem(KEY, JSON.stringify(pins));
      if (this.detailed) journal(this.#storage()).recordCheck(receipt, pins);
    } catch {
      this.problem =
        "Couldn’t save this check on this device. Save your receipt separately.";
    }
  }
}
