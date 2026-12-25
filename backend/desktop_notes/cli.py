"""Console entry point for the four window operations."""
from __future__ import annotations

import io
import json
import re
import subprocess
import sys
import time
from pathlib import Path, PureWindowsPath

from . import __version__, window_ipc as ipc
from .config import system_language


_COMMANDS = {
    "list": ("list", "List open note windows without starting the app.", "列出已打开的便签窗口，不启动应用。"),
    "open": ('open "Plan.md"', "Open a note or focus its window.", "打开已有便签。如果已打开，切换到原窗口。"),
    "switch": (
        'switch --from "Old.md" --to "New.md"',
        "Save and switch in place. An open target keeps both windows. A closed source opens the target.",
        "保存后在原窗口切换。目标已打开时保留两窗，原窗口未打开时直接打开目标。",
    ),
    "close": ('close "Plan.md"', "Save and close the window. Keep the file.", "保存后关闭窗口，保留便签文件。"),
}


def help_text(command: str | None, language: str) -> str:
    chinese = language == "zh-CN"
    lines = [f"Bitty Note CLI {__version__}", ""]
    for key in ([command] if command else _COMMANDS):
        example, english, localized = _COMMANDS[key]
        lines.extend([f"  bitty-note-cli.exe {example}", f"    {localized if chinese else english}"])
    if command != "list":
        lines.extend(["", "请使用保存目录中的 .md 文件名，不含路径。"
                      if chinese else "Use active .md filenames without paths."])
    if not command:
        lines.extend(["", "  bitty-note-cli.exe [command] --help  (-h)", "  bitty-note-cli.exe --version"])
    return "\n".join(lines)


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
    args = sys.argv[1:]
    command = args[0] if args and args[0] in _COMMANDS else None
    if args and args[-1] in ("-h", "--help") and (len(args) == 1 or (len(args) == 2 and command)):
        # Windows pipes otherwise use the local ANSI code page, unlike the console.
        if isinstance(sys.stdout, io.TextIOWrapper) and not sys.stdout.isatty():
            sys.stdout.reconfigure(encoding="utf-8")
        print(help_text(command, system_language()))
        return 0
    if args == ["--version"]:
        print(json.dumps({"ok": True, "version": __version__}))
        return 0
    try:
        result = execute(parse(args))
    except (OSError, ValueError):
        result = {"ok": False, "error": "APP_UNAVAILABLE"}
    if not isinstance(result, dict) or not isinstance(result.get("ok"), bool):
        result = {"ok": False, "error": "APP_UNAVAILABLE"}
    if result.get("error") == "INVALID_ARGUMENT":
        result["hint"] = f"bitty-note-cli.exe {command} --help" if command else "bitty-note-cli.exe --help"
        if not args:
            result["usage"] = f"bitty-note-cli.exe <{'|'.join(_COMMANDS)}>"
    print(json.dumps(result, ensure_ascii=True))
    return 0 if result.get("ok") is True else 1


if __name__ == "__main__":
    sys.exit(main())
