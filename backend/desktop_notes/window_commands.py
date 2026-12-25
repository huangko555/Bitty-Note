"""Dispatch only to real note sessions. Never mutate an editor behind its back."""
from __future__ import annotations

import json
from ntpath import normcase
import threading
import time

from .cli import valid_request
from .errors import NoteNotFoundError, UserVisibleError
from .window_coordinator import WindowCoordinator, WindowSession
from .window_ipc import COMMAND_TIMEOUT


def failure(code: str) -> dict:
    return {"ok": False, "error": code}


def _editor(session: WindowSession, expected: str, target: str | None) -> str:
    # pywebview resolves promises asynchronously. A successful close destroys
    # the WebView before it can reply, so wait for actual native unregistration.
    done = threading.Event()
    result = "WINDOW_BUSY"

    def reply(value):
        nonlocal result
        if value == "closing":
            return
        if value in ("switched", "focused", "SAVE_FAILED", "SAVE_CONFLICT", "WINDOW_BUSY",
                     "NOTE_NOT_FOUND", "APP_UNAVAILABLE"):
            result = value
        done.set()

    current = session.note_name
    # Unicode casefold can merge distinct Windows filenames (e.g. ß and ss).
    # Never close or replace a different note on an ambiguous owner lookup.
    if not current or normcase(current) != normcase(expected):
        return "WINDOW_BUSY"
    args = json.dumps([current, target])
    session.window.evaluate_js(f"window.desktopNotesCommand(...{args})", callback=reply)
    deadline = time.monotonic() + COMMAND_TIMEOUT
    while time.monotonic() < deadline:
        if session.closed.is_set():
            return "closed" if target is None else "WINDOW_BUSY"
        if done.wait(0.05):
            return result
    return "TIMEOUT"


def _ready(session: WindowSession | None) -> bool:
    return bool(session and session.initialized.wait(COMMAND_TIMEOUT) and not session.closed.is_set())


def dispatch(coordinator: WindowCoordinator, request: dict) -> dict:
    if not valid_request(request):
        return failure("INVALID_ARGUMENT")
    command = request["command"]
    if command == "list":
        sessions = coordinator.note_windows()
        if any(s.loading for s in sessions):
            return failure("WINDOW_BUSY")
        windows = [{"name": s.note_name, "alwaysOnTop": s.bridge.get_always_on_top()["enabled"]}
                   for s in sessions if s.note_name]
        return {"ok": True, "running": True, "windows": windows}

    if command == "close":
        name = request["name"]
        session = coordinator.note_window(name)
        if not session:
            return {"ok": True, "action": "already_closed", "name": name}
        if not _ready(session) or coordinator.note_window(name) is not session:
            return failure("WINDOW_BUSY")
        status = _editor(session, name, None)
        if status != "closed":
            return failure(status)
        return {"ok": True, "action": status, "name": name}

    target = request["to"] if command == "switch" else request["name"]
    try:
        coordinator.repository.open_note(target)
    except NoteNotFoundError:
        return failure("NOTE_NOT_FOUND")
    except (UserVisibleError, OSError):
        return failure("NOTE_UNREADABLE")

    source = coordinator.note_window(request["from"]) if command == "switch" else None
    if source and not coordinator.note_window(target):
        if not _ready(source) or coordinator.note_window(request["from"]) is not source:
            return failure("WINDOW_BUSY")
        status = _editor(source, request["from"], target)
        if status not in ("switched", "focused"):
            return failure(status)
    else:
        status = coordinator.open_auxiliary(target)["status"]

    window = coordinator.note_window(target)
    if (not _ready(window) or coordinator.note_window(target) is not window
            or normcase(window.note_name or "") != normcase(target)):
        return failure("WINDOW_BUSY")
    return {"ok": True, "action": status, **{k: v for k, v in request.items() if k != "command"}}
