"""A private socket pair, no listener. Only the controller reads the OAuth key."""

import http.client
import json
import select
import socket
import sys
from pathlib import Path

from fornivo.box_cloud import App
from fornivo.box_session import Controller
from fornivo.http_service import MAX_BODY
from fornivo.release import canonical
from fornivo.scope import Blocked, require

FAILURE = "Box is unavailable. You can still download the ZIP."
MAX_ENVELOPE = 1024
# One bounded archive and receipt encoded for the private socket.
MAX_REPLY = 7 * 1024 * 1024
ROUTES = tuple(
    "/api/box/" + action
    for action in (
        "begin",
        "connect",
        "folders",
        "save",
        "cancel",
        "read-begin",
        "read-connect",
        "read-folders",
        "read-open",
        "read-cancel",
    )
)


class Channel:
    """Calls are serialized by the Box route handler."""

    def __init__(self, sock: socket.socket):
        self.sock = sock
        sock.settimeout(90)
        self.reader = sock.makefile("rb")

    def dispatch_box(
        self, action: str, key: str, approval: str, body: bytes
    ) -> dict[str, object]:
        header = canonical([action, key, approval, len(body)])
        require(len(header) < MAX_ENVELOPE, "Invalid Box approval.")
        try:
            self.sock.sendall(header + b"\n" + body)
            reply = json.loads(self.reader.readline(MAX_REPLY + 1))
        except (OSError, ValueError) as exc:
            self.sock.close()
            raise Blocked(FAILURE) from exc
        if "error" in reply:
            raise Blocked(reply["error"])
        return reply["result"]


def respond(controller: Controller, header: bytes, reader) -> bytes:
    try:
        action, key, approval, size = json.loads(header)
        require(0 < size <= MAX_BODY, FAILURE)
        data = reader.read(size)
        require(len(data) == size, FAILURE)
        result = controller.dispatch_box(action, key, approval, data)
        encoded = canonical({"result": result})
        require(len(encoded) < MAX_REPLY, FAILURE)
        return encoded
    except Blocked as exc:
        return canonical({"error": str(exc)})
    except (
        OSError,
        http.client.HTTPException,
        RuntimeError,
        ValueError,
        KeyError,
        IndexError,
        TypeError,
        AttributeError,
        RecursionError,
    ):
        return canonical({"error": FAILURE})


def listen(controller: Controller, sock: socket.socket) -> None:
    with sock, sock.makefile("rb") as reader:
        while True:
            if not select.select([sock], [], [], 5)[0]:
                controller.expire()
                continue
            header = reader.readline(MAX_ENVELOPE + 1)
            if not header or not header.endswith(b"\n"):
                break
            sock.sendall(respond(controller, header, reader) + b"\n")
        for key in list(controller.sessions):
            controller.close(key)


if __name__ == "__main__":
    fd, origin = sys.argv[1:]
    config = json.loads(Path("/etc/fornivo/box.json").read_bytes())
    app = App(config["client"], config["secret"], origin + "/box/callback")
    listen(Controller(app), socket.socket(fileno=int(fd)))
