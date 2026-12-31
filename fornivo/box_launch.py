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


def launch(args: list[str]) -> None:
    if len(args) != 5 or not args[0].startswith("https://") or not sys.flags.isolated:
        raise SystemExit("Invalid launcher configuration")
    web, private = socket.socketpair()
    if os.fork() == 0:
        web.close()
        os.chdir("/")
        private.set_inheritable(True)
        os.execv(
            PRIV, command(CONTROLLER_ID, "box_bridge", [str(private.fileno()), args[0]])
        )
    private.close()
    web.set_inheritable(True)
    channels = [str(web.fileno())]
    if Path("/etc/fornivo-near/inference.key").is_file():
        guide, child = socket.socketpair()
        if os.fork() == 0:
            web.close()
            guide.close()
            child.set_inheritable(True)
            os.chdir("/")
            os.execv(
                PRIV, command(GUIDE_ID, "guidance", [str(child.fileno()), args[-1]])
            )
        child.close()
        guide.set_inheritable(True)
        channels.append(str(guide.fileno()))
    os.execv(PRIV, command("nobody", "public", [*args, *channels]))


if __name__ == "__main__":
    launch(sys.argv[1:])
