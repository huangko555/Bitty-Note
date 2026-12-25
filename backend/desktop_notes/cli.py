"""Console entry point for the four window operations."""
from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from pathlib import Path, PureWindowsPath

from . import window_ipc as ipc


def valid_request(request: object) -> bool:
    if not isinstance(request, dict) or not isinstance(request.get("command"), str):
        return False
    fields = {"list": (), "open": ("name",), "close": ("name",), "switch": ("from", "to")}
    names = fields.get(request["command"])
    if names is None or set(request) != {"command", *names}:
        return False
    for field in names:
        name = request[field]
        if (not isinstance(name, str) or not 3 < len(name) <= 103
                or not name.lower().endswith(".md") or PureWindowsPath(name).is_reserved()
                or re.search(r'[<>:"/\\|?*\x00-\x1f\ud800-\udfff]', name)):
            return False
    return True


def parse(args: list[str]) -> dict:
    if args == ["list"]:
        return {"command": "list"}
    if len(args) == 2 and args[0] in ("open", "close"):
        return {"command": args[0], "name": args[1]}
    if len(args) == 5 and args[0] == "switch" and {args[1], args[3]} == {"--from", "--to"}:
        return {"command": "switch", args[1][2:]: args[2], args[3][2:]: args[4]}
    return {}


def _launch():
    if getattr(sys, "frozen", False):
        argv = [str(Path(sys.executable).with_name("Bitty-Note.exe"))]
    else:
        argv = [sys.executable, "-m", "desktop_notes.main"]
    # A persistent GUI must never keep the caller's result pipes open.
    return subprocess.Popen([*argv, "--cli-start"], stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            creationflags=subprocess.CREATE_NO_WINDOW)


def execute(request: dict) -> dict:
    if not valid_request(request):
        return {"ok": False, "error": "INVALID_ARGUMENT"}
    process = None
    if not ipc.running():
        if request["command"] == "list":
            return {"ok": True, "running": False, "windows": []}
        if request["command"] == "close":
            return {"ok": True, "action": "already_closed", "name": request["name"]}
        process = _launch()
    deadline = time.monotonic() + (65 if process else 6)
    while True:
        try:
            pipe = ipc.connect()
            break
        except OSError as exc:
            if exc.winerror not in (2, 231):
                raise
            if time.monotonic() >= deadline:
                return {"ok": False, "error": "WINDOW_BUSY" if exc.winerror == 231 else "APP_UNAVAILABLE"}
            if process and process.poll() is not None and not ipc.running():
                return {"ok": False, "error": "APP_UNAVAILABLE"}
            time.sleep(0.05)
    with pipe:
        try:
            return ipc.exchange(pipe, request)
        except (TimeoutError, EOFError, OSError):
            # Once sent, an operation may have completed. Never replay it blindly.
            return {"ok": False, "error": "TIMEOUT"}


def main() -> int:
    try:
        result = execute(parse(sys.argv[1:]))
    except (OSError, ValueError):
        result = {"ok": False, "error": "APP_UNAVAILABLE"}
    if not isinstance(result, dict) or not isinstance(result.get("ok"), bool):
        result = {"ok": False, "error": "APP_UNAVAILABLE"}
    print(json.dumps(result, ensure_ascii=True))
    return 0 if result.get("ok") is True else 1


if __name__ == "__main__":
    sys.exit(main())
