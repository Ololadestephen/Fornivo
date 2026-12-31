"""Linux pilot launcher. Run this root-owned file in isolated Python mode.

Use different unprivileged identities for HTTP and OAuth. The web process
inherits one end of a socket, never the controller's configuration file.
"""

import os
import socket
import sys
from pathlib import Path

CONTROLLER_ID = "49921"
GUIDE_ID = "49922"
PRIV = "/usr/bin/setpriv"


def command(identity: str, module: str, args: list[str]) -> list[str]:
    return [
        PRIV,
        "--reuid=" + identity,
        "--regid=" + ("nogroup" if identity == "nobody" else identity),
        "--clear-groups",
        "--no-new-privs",
        "--bounding-set=-all",
        "/usr/bin/env",
        "-i",
        "PATH=/usr/bin:/bin",
        "LANG=C.UTF-8",
        "HOME=/nonexistent",
        "PYTHONPATH=/opt/fornivo",
        "/usr/bin/python3",
        "-P",
        "-B",
        "-m",
        "fornivo." + module,
        *args,
    ]


def private_service(identity: str, module: str, argument: str) -> socket.socket:
    web, child = socket.socketpair()
    if os.fork() == 0:
        web.close()
        os.chdir("/")
        child.set_inheritable(True)
        os.execv(PRIV, command(identity, module, [str(child.fileno()), argument]))
    child.close()
    return web


def launch(args: list[str]) -> None:
    if len(args) != 5 or not args[0].startswith("https://") or not sys.flags.isolated:
        raise SystemExit("Invalid launcher configuration")
    channels = [private_service(CONTROLLER_ID, "box_bridge", args[0])]
    if Path("/etc/fornivo-near/inference.key").is_file():
        channels.append(private_service(GUIDE_ID, "guidance", args[-1]))
    # Only expose the parent ends to HTTP after both helpers have exec'd with
    # close-on-exec descriptors. Never pass a Box socket to the model runtime.
    for channel in channels:
        channel.set_inheritable(True)
    descriptors = [str(channel.fileno()) for channel in channels]
    os.execv(PRIV, command("nobody", "public", [*args, *descriptors]))


if __name__ == "__main__":
    launch(sys.argv[1:])
