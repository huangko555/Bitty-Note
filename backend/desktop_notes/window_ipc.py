"""Local, single-user Windows pipe. Exchange bounded JSON only, never pickle."""
from __future__ import annotations

import ctypes as ct
import json
import logging
import os
import re
import threading
from ctypes import wintypes as wt
from pathlib import Path
from typing import Callable

MUTEX = r"Local\Bitty.Singleton"
MAX_REQUEST = 8192
MAX_RESPONSE = 1024 * 1024
COMMAND_TIMEOUT = 35


def instance_suffix() -> str:
    token = os.environ.get("BITTY_TEST_INSTANCE", "")
    profile = Path(os.environ.get("LOCALAPPDATA", ""))
    if (re.fullmatch(r"[0-9a-f]{32}", token) and profile.name == token
            and profile.parent.name == "native-e2e"):
        return f".Test.{token}"
    return ""


def running() -> bool:
    kernel = ct.windll.kernel32
    kernel.OpenMutexW.restype = wt.HANDLE
    handle = kernel.OpenMutexW(0x100000, False, MUTEX + instance_suffix())
    if not handle:
        if kernel.GetLastError() != 2:
            raise ct.WinError()
        return False
    kernel.CloseHandle(wt.HANDLE(handle))
    return True


def _user_sid() -> str:
    # GetCurrentProcessToken pseudo-handle, TokenUser.
    api = ct.windll.advapi32
    buf = ct.create_string_buffer(256)
    size = wt.DWORD()
    if not api.GetTokenInformation(wt.HANDLE(-4), 1, buf, len(buf), ct.byref(size)):
        raise ct.WinError()
    value = wt.LPWSTR()
    if not api.ConvertSidToStringSidW(ct.c_void_p.from_buffer(buf), ct.byref(value)):
        raise ct.WinError()
    try:
        return value.value
    finally:
        ct.windll.kernel32.LocalFree(value)


def address() -> str:
    session = wt.DWORD()
    if not ct.windll.kernel32.ProcessIdToSessionId(os.getpid(), ct.byref(session)):
        raise ct.WinError()
    return rf"\\.\pipe\Bitty.Note.v1.{session.value}.{_user_sid()}{instance_suffix()}"


class _SecurityAttributes(ct.Structure):
    _fields_ = [("length", wt.DWORD), ("descriptor", wt.LPVOID), ("inherit", wt.BOOL)]


def _create_pipe():
    import _winapi as win
    from multiprocessing.connection import PipeConnection

    attrs = _SecurityAttributes()
    attrs.length = ct.sizeof(attrs)
    descriptor = wt.LPVOID()
    convert = ct.windll.advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW
    if not convert(f"D:P(A;;GA;;;{_user_sid()})", 1, ct.byref(descriptor), None):
        raise ct.WinError()
    try:
        attrs.descriptor = descriptor
        handle = win.CreateNamedPipe(
            address(), win.PIPE_ACCESS_DUPLEX | win.FILE_FLAG_OVERLAPPED | win.FILE_FLAG_FIRST_PIPE_INSTANCE,
            win.PIPE_TYPE_MESSAGE | win.PIPE_READMODE_MESSAGE | 0x8,  # PIPE_REJECT_REMOTE_CLIENTS
            1, MAX_RESPONSE, MAX_REQUEST, 0, ct.addressof(attrs),
        )
        return PipeConnection(handle)
    finally:
        ct.windll.kernel32.LocalFree(descriptor)


def connect():
    import _winapi as win
    from multiprocessing.connection import PipeConnection

    # SQOS + SECURITY_IDENTIFICATION prevents the server impersonating the CLI.
    handle = win.CreateFile(address(), win.GENERIC_READ | win.GENERIC_WRITE, 0, 0,
                            win.OPEN_EXISTING, win.FILE_FLAG_OVERLAPPED | 0x110000, 0)
    try:
        win.SetNamedPipeHandleState(handle, win.PIPE_READMODE_MESSAGE, None, None)
        return PipeConnection(handle)
    except OSError:
        win.CloseHandle(handle)
        raise


def exchange(pipe, request: dict) -> dict:
    pipe.send_bytes(json.dumps(request).encode())
    if not pipe.poll(COMMAND_TIMEOUT + 5):
        raise TimeoutError()
    result = json.loads(pipe.recv_bytes(MAX_RESPONSE))
    try:
        pipe.send_bytes(b"ok")
    except OSError:
        pass  # The last window may already have exited after delivering its reply.
    return result


def start_server(dispatch: Callable[[dict], dict]) -> threading.Event:
    """Serialize commands and allow the last close to respond before process exit."""
    import _winapi as win

    idle = threading.Event()
    idle.set()

    def serve():
        try:
            with _create_pipe() as pipe:
                while True:
                    try:
                        pending = win.ConnectNamedPipe(pipe.fileno(), overlapped=True)
                        pending.GetOverlappedResult(True)
                        # An oversized recv_bytes permanently disables reading on
                        # this shared connection. Reject it before consuming it.
                        if not pipe.poll(2) or win.PeekNamedPipe(pipe.fileno())[1] > MAX_REQUEST:
                            continue
                        idle.clear()
                        try:
                            request = json.loads(pipe.recv_bytes(MAX_REQUEST))
                            result = dispatch(request)
                        except (ValueError, RecursionError):
                            result = {"ok": False, "error": "INVALID_ARGUMENT"}
                        except Exception:
                            logging.exception("Window command failed")
                            result = {"ok": False, "error": "APP_UNAVAILABLE"}
                        pipe.send_bytes(json.dumps(result).encode())
                        # DisconnectNamedPipe discards unread responses.
                        if pipe.poll(2) and win.PeekNamedPipe(pipe.fileno())[1] <= 2:
                            pipe.recv_bytes(2)
                    except (OSError, EOFError):
                        pass
                    finally:
                        idle.set()
                        ct.windll.kernel32.DisconnectNamedPipe(wt.HANDLE(pipe.fileno()))
        except OSError:
            logging.exception("Window commands unavailable")

    threading.Thread(target=serve, name="window-commands", daemon=True).start()
    return idle
