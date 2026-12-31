import { historyAdvice, reviewAction, sameSelection } from "./assessment.js";

import { journal, summarize } from "./journal.js";

const KEY = "fornivo.checks.v1";
const LIMIT = 5;
const hash = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function fingerprint(selection, checked) {
  const entry = {
    archive: selection.archive,
    files: selection.files.map(({ sha256 }) => ({ sha256 })),
    table: Boolean(selection.table),
    date: checked.slice(0, 10),
  };
  if (!valid(entry)) throw new Error("Invalid receipt fingerprints.");
  return entry;
}
function valid(entry) {
  return (
    hash(entry?.archive) &&
    typeof entry.table === "boolean" &&
    typeof entry.date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(entry.date) &&
    Array.isArray(entry.files) &&
    entry.files.length === (entry.table ? 1 : 2) &&
    entry.files.every((f) => hash(f?.sha256))
  );
}

// Local storage is a hint only. Never trust it for results, tickets or exports.
function stored(storage) {
  const text = storage.getItem(KEY);
  if (text === null) return null;
  if (text.length > 4096) throw new Error();
  const list = JSON.parse(text);
  if (!Array.isArray(list) || list.length > LIMIT || !list.every(valid))
    throw new Error();
  return list.map((row) => fingerprint(row, row.date));
}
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
  const recent = [];
  let problem = "";
  function read() {
    try {
      return stored(storage());
    } catch {
      problem =
        "Device history is unavailable. You can clear it or keep checking in this tab.";
      return null;
    }
  }
  return {
    get size() {
      return recent.length;
    },
    get enabled() {
      return read() !== null;
    },
    get problem() {
      return problem;
    },
    get detailed() {
      try {
        return this.enabled && journal(storage()).enabled;
      } catch {
        return false;
      }
    },
    setDetailed(enabled) {
      try {
        journal(storage()).set(enabled && this.enabled);
        problem = "";
      } catch {
        problem =
          "Couldn’t update saved observations. Check this site’s storage settings.";
      }
    },
    setEnabled(enabled) {
      try {
        if (enabled) {
          if (read() === null) storage().setItem(KEY, "[]");
        } else {
          storage().removeItem(KEY);
          journal(storage()).set(false);
        }
        problem = "";
      } catch {
        problem = enabled
          ? "Couldn’t enable device history."
          : "Couldn’t clear device history. Clear this site’s data in your browser.";
      }
    },
    clear() {
      recent.length = 0;
      this.setEnabled(false);
    },
    sources(reportHash) {
      return new Set(
        recent
          .concat(read() ?? [])
          .filter((p) => !p.table && p.files[0].sha256 === reportHash)
          .map((p) => p.files[1].sha256),
      );
    },
    prior(s) {
      // Prefer exact bytes over a changed source or a filename match.
      // For ties keep the richer receipt from this tab.
      const p = find(recent.concat(read() ?? []), s);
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
            : journal(storage()).lookup(p);
        } catch {
          problem =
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
    },
    remember(s, receipt) {
      const index = recent.findIndex((p) => sameSelection(p, s));
      if (index >= 0) recent.splice(index, 1);
      recent.unshift({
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
      recent.length = Math.min(LIMIT, recent.length);
      if (!receipt) return;
      const list = read();
      if (list === null) return;
      try {
        const row = fingerprint(s, receipt.checked);
        const pins = [row, ...list.filter((p) => !sameSelection(p, row))].slice(
          0,
          LIMIT,
        );
        storage().setItem(KEY, JSON.stringify(pins));
        if (this.detailed) journal(storage()).save(receipt, pins);
      } catch {
        problem =
          "Couldn’t save this check on this device. Save your receipt separately.";
      }
    },
  };
}
