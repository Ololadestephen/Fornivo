"""Compare a completed Gate 0 receipt to a separately observed Box snapshot."""

from dataclasses import dataclass
from typing import Literal

from gate0.fixture import REPORT, SOURCE

Snapshot = dict[str, dict[str, object]]
IDENTITY = ("id", "version", "parent", "sha256", "size")


@dataclass(frozen=True)
class Currentness:
    status: Literal["CURRENT", "OUTDATED", "BLOCKED", "UNKNOWN"]
    changed: tuple[str, ...] = ()


def compare(pinned: Snapshot, current: Snapshot | None) -> Currentness:
    required = {REPORT, SOURCE}
    if set(pinned) != required or current is None:
        return Currentness("UNKNOWN")
    if missing := required - current.keys():
        return Currentness("BLOCKED", tuple(sorted(missing)))
    if set(current) != required:
        return Currentness("UNKNOWN")
    changed = []
    for name in sorted(required):
        before, after = pinned[name], current[name]
        if not all(before.get(key) and after.get(key) for key in IDENTITY):
            return Currentness("UNKNOWN")
        if any(before[key] != after[key] for key in IDENTITY):
            changed.append(name)
    return (
        Currentness("OUTDATED", tuple(changed)) if changed else Currentness("CURRENT")
    )
