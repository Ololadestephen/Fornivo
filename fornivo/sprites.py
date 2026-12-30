"""Local Fly CLI broker for serial, budgeted runs. Never sent to a worker."""

import json
import os
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

from fornivo.release import canonical, digest
from fornivo.scope import Blocked, require

CASES = ("missing", "rate3", "rate4", "replay", "fresh")
LIMITS = {"controller": 4, "template": 10, **dict.fromkeys(CASES, 4)}
DENY = {"rules": [{"domain": "*", "action": "deny"}]}
LABEL = "fornivo-controller"
POLICY = {
    "sprite_labels": [LABEL],
    "allowed_endpoints": ["/2.0/folders/*", "/2.0/files/*"],
    "blocked_endpoints": ["/upload/*"],
}


def now() -> str:
    return datetime.now(UTC).isoformat()


def write_once(path: Path, data: bytes) -> None:
    with path.open("xb") as f:
        os.fchmod(f.fileno(), 0o600)
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    require(path.read_bytes() == data, "Private receipt readback failed")


def check_limit(info: dict, role: str) -> None:
    usage = info["spend_limit"]
    require(
        usage["amount_cents"] == LIMITS[role] and usage["reached"] is False,
        "Spend limit unconfirmed",
    )
    require(
        info["url_settings"]["auth"] == "sprite" and info["secret_env_names"] == [],
        "Unexpected exposure or secrets",
    )
    require(info["config"]["ephemeral_disk"] == (role in CASES), "Unexpected disk type")


class Records:
    """Read the local run journal without a provider client."""

    def __init__(self, folder: Path):
        self.folder = folder
        require(
            bool(re.fullmatch("fornivo-(?:m2|run)-[a-f0-9]{8}", folder.name)),
            "Invalid run directory",
        )

    def read(self, key: str) -> dict:
        return json.loads((self.folder / (key + ".json")).read_bytes())

    def name(self, role: str) -> str:
        require(role in LIMITS, "Invalid role")
        return self.folder.name + "-" + role


class Fly(Records):
    def __init__(self, cli: Path, folder: Path):
        super().__init__(folder)
        self.cli = cli.resolve(strict=True)

    def record(self, key: str, value: dict) -> None:
        write_once(self.folder / (key + ".json"), canonical(value))

    def call(self, *args: str, data: bytes = b"", timeout: int = 90) -> bytes:
        try:
            result = subprocess.run(
                [self.cli, *args],
                input=data,
                capture_output=True,
                timeout=timeout,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise Blocked("Timed out during " + args[0]) from exc
        if result.returncode:
            # Suppress raw provider output, including connector URLs and credentials.
            labels = (
                "permission denied",
                "not found",
                "insufficient",
                "timeout",
                "invalid",
                "conflict",
                "unauthorized",
                "not allowed",
                "not supported",
                "already exists",
                "unknown flag",
                "not running",
                "rate limit",
                "failed to start",
                "no such file",
                "connection reset",
            )
            reason = [x for x in labels if x.encode() in result.stderr.lower()]
            raise Blocked(f"Fly {args[0]} {args[1]} exit {result.returncode} {reason}")
        return result.stdout

    def get(self, path: str) -> dict:
        return json.loads(
            self.call(
                "sprites",
                "api",
                "-o",
                "personal",
                "/v1/" + path,
                "-H",
                "Sprites-Api-Version: 2026-12-01",
            )
        )

    def command(self, verb: str, *args: str, data: bytes = b"") -> dict:
        return json.loads(
            self.call(
                "sprites",
                verb,
                *args,
                "-o",
                "personal",
                "--json",
                data=data,
                timeout=160,
            )
        )

    def inventory(self) -> dict[str, str]:
        result = self.get("sprites")
        require(not result["has_more"], "Incomplete inventory")
        return {s["name"]: s["id"] for s in result["sprites"]}

    def connection(self) -> dict:
        (box,) = [
            c
            for c in self.get("oauth/connections")["connections"]
            if c["provider"] == "box"
        ]
        pin = self.read("scope")
        require(
            box["access_policy"] == POLICY
            and not box.get("needs_reauth")
            and digest(box["provider_account_id"].encode())
            == pin["provider_account_sha256"],
            "Box account or policy drift",
        )
        return {
            "account": box["provider_account_id"],
            "connection": box["id"],
            "policy": POLICY,
        }

    def billing(self) -> dict:
        b = json.loads(self.call("billing", "-o", "personal", "--json"))
        require(
            not b["unavailable"]
            and b["plan"] == "Free Plan"
            and b["billing_status"] == "CURRENT",
            "Billing preflight failed",
        )
        credits = {
            c["name"]: c["remaining_cents"]
            for c in b["credits"]
            if c["expires_at"]
            and datetime.fromisoformat(c["expires_at"]) > datetime.now(UTC)
        }
        require(
            credits.get("Sprites: Trial Credit", 0) >= 50
            and credits.get("Free Plan Credit", 0) >= 50
            and credits.get("Sprites: Storage Allowance", 0) > 0
            and b["period"]["total_cents"] == 0,
            "Insufficient existing coverage",
        )
        return {
            "time": now(),
            "plan": b["plan"],
            "period": b["period"],
            "credit_cents": credits,
        }

    def detail(self, role: str) -> dict:
        info = self.get("sprites/" + self.name(role))
        ref = self.read(role + "-created")
        require(
            info["id"] == ref["id"]
            and info["name"] == ref["name"]
            and info["backend"] == "sprites_2",
            "Resource identity changed",
        )
        return info

    def occupants(self, role: str) -> list[str]:
        expected = [] if role == "controller" else ["controller"]
        if role in CASES:
            expected.append("template")
        return expected

    def preflight(self, role: str) -> None:
        expected = self.occupants(role)
        require(
            not (self.folder / (role + "-intent.json")).exists(),
            "Duplicate provisioning request",
        )
        with ThreadPoolExecutor(max_workers=4) as pool:
            settings = pool.submit(self.get, "organization/settings")
            bill = pool.submit(self.billing)
            policy = pool.submit(self.connection)
            slots = self.inventory()
        policy.result()
        require(
            slots == {self.name(k): self.read(k + "-created")["id"] for k in expected},
            "Slot inventory changed",
        )
        require(
            settings.result()["settings"]["new_sprite_backend"] == "compute_provider",
            "Sprites 2 required",
        )
        scope = self.read("scope")
        require(
            scope["budget_cents"] == 50
            and scope["upgrade"] is False
            and scope["cleanup_approved"] is True
            and sum(LIMITS.values()) + 16 <= scope["budget_cents"],
            "Limit allocation or approval mismatch",
        )
        self.record(
            role + "-intent",
            {"before": slots, "billing": bill.result(), "limit_cents": LIMITS[role]},
        )

    def provision(self, role: str) -> dict:
        self.preflight(role)
        name = self.name(role)
        if role in CASES:
            template = self.detail("template")
            check_limit(template, "template")
            args = (
                "fork",
                self.name("template"),
                "--checkpoint",
                self.read("checkpoint")["id"],
                "--name",
                name,
                "--ephemeral-disk",
            )
        else:
            label = LABEL if role == "controller" else self.name("template")
            args = (
                "create",
                name,
                "--label",
                label,
                "--no-start",
                "--idle-timeout",
                "20s",
                "--max-cpus",
                "1",
                "--max-ram-gb",
                "2",
            )
        raw = self.command(*args)
        created = raw.get("sprite", raw)
        require(created["name"] == name, "Unexpected Sprite name")
        if role in CASES:
            created = self.get("sprites/" + name)
            require(
                created["fork_origin"]["source_compute_ref"] == template["ref"]
                and created["fork_origin"]["checkpoint_id"]
                == self.read("checkpoint")["id"]
                and created["config"]["ephemeral_disk"] is True,
                "Unexpected fork lineage",
            )
        require(created["name"] == name and created["id"], "Unexpected created Sprite")
        self.record(
            role + "-created", {"id": created["id"], "name": name, "time": now()}
        )
        self.command("spend-limit", "set", name, f"{LIMITS[role] / 100:.2f}")
        info = self.detail(role)
        check_limit(info, role)
        return info

    def execute(
        self, role: str, *args: str, data: bytes = b"", seconds: int = 70
    ) -> bytes:
        check_limit(self.detail(role), role)
        return self.call(
            "sprites",
            "exec",
            "-o",
            "personal",
            "-s",
            self.name(role),
            "--no-port-forward",
            "--stdin",
            "--timeout",
            f"{seconds}s",
            "--",
            *args,
            data=data,
            timeout=seconds + 20,
        )

    def retire(self, role: str) -> None:
        info = self.detail(role)
        require(self.read("scope")["cleanup_approved"] is True, "Cleanup not approved")
        require(
            (self.folder / (role + "-receipt.json")).is_file()
            or (self.folder / (role + "-failure.json")).is_file(),
            "Persist result before cleanup",
        )
        self.record(
            role + "-final",
            {"time": now(), "id": info["id"], "spend": info.get("spend_limit")},
        )
        self.call(
            "sprites",
            "destroy",
            self.name(role),
            "-o",
            "personal",
            "--yes",
            "--wait",
            timeout=150,
        )
        slots = self.inventory()
        require(self.name(role) not in slots, "Cleanup unconfirmed")
        self.record(
            role + "-cleanup",
            {"time": now(), "deleted": info["id"], "remaining": len(slots)},
        )
