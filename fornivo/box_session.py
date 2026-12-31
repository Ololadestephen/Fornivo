"""Short-lived Box authorization for a single previously verified release."""

import http.client
import json
import secrets
from dataclasses import dataclass, field
from time import monotonic

from fornivo.box import box_id
from fornivo.box_cloud import Account, App, Reader
from fornivo.box_reopen import Selection, reopen, selection
from fornivo.delivery import Delivery
from fornivo.release import Readiness
from fornivo.scope import require

EXPIRED = "Box sign-in expired. Reconnect to Box or download the ZIP."
LIFETIME = 300


@dataclass(repr=False)
class Session:
    delivery: Delivery | None
    selected: Selection | None = None
    state: str = field(default_factory=lambda: secrets.token_urlsafe(32))
    until: float = field(default_factory=lambda: monotonic() + LIFETIME)
    folder: str = field(
        default_factory=lambda: "Fornivo release " + secrets.token_hex(6)
    )
    account: Reader | None = None
    destination: str | None = None
    available: set[str] = field(default_factory=lambda: {"0"})
    pages: int = 0
    marker: str = ""

    def browse(self, key: str, more: bool) -> dict[str, object]:
        require(self.account is not None, EXPIRED)
        require(
            self.pages < 30 and key in self.available, "Choose a listed private folder."
        )
        if more:
            require(bool(self.marker) and key == self.destination, EXPIRED)
        self.selected = None
        self.pages += 1
        result = self.account.folders(key, self.marker if more else "").copy()
        self.marker = result.pop("next")
        self.available.update(item["id"] for item in result["folders"])
        self.destination = key
        page = {**result, "id": key, "more": bool(self.marker)}
        if self.delivery is None:
            self.selected = selection(self.account, key)
            return {**page, "selection": self.selected}
        return {**page, "release": self.folder}


class Controller:
    """Invoked serially. Remove the session before attempting any remote write."""

    def __init__(self, app: App):
        self.app = app
        self.sessions: dict[str, Session] = {}

    def close(self, key: str) -> bool:
        session = self.sessions.pop(key, None)
        if session and session.account:
            return self.revoke(session.account.token)
        return True

    def revoke(self, token: str) -> bool:
        try:
            self.app.revoke(token)
            return True
        except (OSError, ValueError, RuntimeError, http.client.HTTPException):
            return False

    def expire(self) -> None:
        for key, session in list(self.sessions.items()):
            if session.until <= monotonic():
                self.close(key)

    def finish_sign_in(self, session: Session, body: bytes) -> dict[str, object]:
        data = json.loads(body)
        code = data["code"]
        require(
            session.state
            and secrets.compare_digest(session.state, data["state"])
            and isinstance(code, str)
            and 0 < len(code) <= 512,
            EXPIRED,
        )
        session.state = ""
        token = self.app.exchange_code(code)
        try:
            session.account = (
                Reader(token) if session.delivery is None else Account(token)
            )
        finally:
            if session.account is None:
                self.revoke(token)
        return session.browse("0", False)

    def begin(
        self, reading: bool, key: str, approval: str, body: bytes
    ) -> dict[str, str]:
        delivery = None
        if reading:
            require(
                approval == "browse-download",
                "Reload and review the Box download permission.",
            )
            require(
                sum(s.delivery is None for s in self.sessions.values()) < 4,
                "Box is busy. Try again shortly.",
            )
        else:
            delivery = Delivery(**json.loads(body))
            refresh = (
                json.loads(delivery.receipt)["result"] == Readiness.REFRESH_REQUIRED
            )
            require(
                approval == ("export-refresh" if refresh else "export"),
                "Approve the whole release first.",
            )
        self.close(key)
        require(len(self.sessions) < 8, "Box is busy. Try again shortly.")
        session = Session(delivery)
        self.sessions[key] = session
        return {
            "url": self.app.authorize(session.state),
            "state": session.state,
        }

    def open_pair(self, key: str, session: Session, approval: str) -> dict[str, object]:
        try:
            require(
                session.account is not None
                and session.destination is not None
                and session.selected is not None
                and secrets.compare_digest(approval, session.selected["approval"]),
                "Confirm the two listed Box versions.",
            )
            result = reopen(session.account, session.destination, session.selected)
        finally:
            revoked = self.close(key)
        return {**result, "revoked": revoked}

    def dispatch_box(
        self, action: str, key: str, approval: str, body: bytes
    ) -> dict[str, object]:
        self.expire()
        reading = action.startswith("read-")
        require(reading == key.startswith("read:"), EXPIRED)
        action = action.removeprefix("read-")
        if action == "begin":
            return self.begin(reading, key, approval, body)
        if action == "cancel":
            return {"revoked": self.close(key)}
        session = self.sessions.get(key)
        require(session is not None and reading == (session.delivery is None), EXPIRED)
        if action == "connect":
            try:
                return self.finish_sign_in(session, body)
            except Exception:
                if reading:
                    self.close(key)
                raise
        if action == "folders":
            choice = json.loads(body)
            return session.browse(box_id(choice["id"]), choice["more"] is True)
        if reading:
            require(action == "open", EXPIRED)
            return self.open_pair(key, session, approval)
        require(action == "save", "Confirm the selected Box destination.")
        return self.save_release(key, session, approval, body)

    def save_release(
        self, key: str, session: Session, approval: str, body: bytes
    ) -> dict[str, object]:
        require(
            session.delivery is not None
            and session.account is not None
            and session.destination is not None
            and approval == "save:" + session.destination + ":" + session.folder,
            "Confirm the selected Box destination.",
        )
        del self.sessions[key]
        try:
            files = session.delivery.files(body)
            # Send the archive last so incomplete folders are easier to recognize.
            archive = files.pop(session.delivery.filename)
            files[session.delivery.filename] = archive
            result = session.account.save(session.destination, session.folder, files)
        finally:
            revoked = self.revoke(session.account.token)
        return {**result, "revoked": revoked}
