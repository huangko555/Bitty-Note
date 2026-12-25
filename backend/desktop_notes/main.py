from __future__ import annotations

import ctypes
import ctypes.wintypes
import json
import logging
import sys
import threading
import time
from dataclasses import dataclass
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Callable

import webview
import velopack

from .bridge import DesktopBridge, NoteWindowStateSaver, WindowStateSaver, javascript_api
from .config import ConfigStore
from .distribution import is_store_package
from .i18n import set_language, text
from .platform_windows import (
    MIN_WINDOW_HEIGHT,
    MIN_WINDOW_WIDTH,
    documents_directory,
    enable_taskbar_minimize,
    install_webview_recovery,
    is_session_locked,
    local_config_path,
    move_window_to_physical,
    resize_window_without_showing,
    refresh_webview_surface,
    set_autostart,
)
from .updates import UpdateService
from .window_coordinator import WindowCoordinator, WindowSession
from .window_commands import dispatch
from .window_ipc import MUTEX as SINGLE_INSTANCE_MUTEX_NAME, instance_suffix as _instance_suffix, start_server


# Each window creates its own WebView2 surface. The first also starts .NET.
FIRST_RUNTIME_TIMEOUT_SECONDS = 60.0
NOTE_RUNTIME_TIMEOUT_SECONDS = 30.0
PAGE_LOAD_TIMEOUT_SECONDS = 30.0
SHOW_MAIN_EVENT_NAME = "Local\\Bitty.ShowMain"


def _auto_update_enabled_on_startup() -> bool:
    path = local_config_path()
    for candidate in (path, path.with_suffix(path.suffix + ".bak")):
        try:
            raw = json.loads(candidate.read_text(encoding="utf-8-sig"))
            if isinstance(raw, dict):
                return raw.get("auto_update", True) is True
        except (OSError, ValueError, TypeError):
            continue
    return not path.exists()


def _configure_logging() -> None:
    try:
        directory = local_config_path().parent / "logs"
        directory.mkdir(parents=True, exist_ok=True)
        handler = RotatingFileHandler(
            directory / "bitty.log", maxBytes=512_000, backupCount=2, encoding="utf-8"
        )
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        logging.getLogger().addHandler(handler)
        logging.getLogger().setLevel(logging.INFO)
    except OSError:
        logging.basicConfig(level=logging.ERROR)


def _show_window_when_ready(
    target_window: object,
    target_bridge: DesktopBridge,
    on_failure: Callable[[], None],
    timeout_seconds: float = PAGE_LOAD_TIMEOUT_SECONDS,
    *,
    runtime_timeout_seconds: float | None = None,
    on_ready: Callable[[], None] | None = None,
    reveal_window: bool = True,
) -> threading.Timer:
    """Reveal only validated content; close promptly on failure or timeout."""
    completion_lock = threading.Lock()
    completed = False
    started = time.monotonic()

    def finish() -> bool:
        nonlocal completed
        with completion_lock:
            if completed:
                return False
            completed = True
            return True

    def reveal() -> None:
        if not finish():
            return
        timer.cancel()
        try:
            if reveal_window:
                target_window.show()
                refresh_webview_surface(target_window)
            if on_ready is not None:
                on_ready()
            logging.info("Note window ready in %.0f ms.", (time.monotonic() - started) * 1000)
        except Exception:
            logging.exception("Failed to initialize a loaded window.")
            on_failure()

    def fail(stage: str) -> None:
        if not finish():
            return
        timer.cancel()
        logging.error(
            "Note window startup failed: stage=%s elapsed_ms=%.0f",
            stage,
            (time.monotonic() - started) * 1000,
        )
        # WebView2 failures arrive on its native UI thread. Recovery calls
        # pywebview APIs that wait for that same thread, so let the event return.
        threading.Thread(
            target=on_failure, name="bitty-note-startup-failure", daemon=True,
        ).start()

    def cancel() -> None:
        if finish():
            timer.cancel()
            target_bridge._cancel_window_startup()

    def timeout() -> None:
        target_bridge.window_failed("timeout")

    page_timer = threading.Timer(timeout_seconds, timeout)
    page_timer.daemon = True
    timer = page_timer
    if runtime_timeout_seconds is not None:
        timer = threading.Timer(runtime_timeout_seconds, timeout)
        timer.daemon = True
    target_window.events.closed += cancel
    target_bridge._set_window_failed_callback(fail)
    target_bridge._set_window_ready_callback(reveal)
    timer.start()
    if runtime_timeout_seconds is not None:
        def page_started() -> None:
            nonlocal timer
            with completion_lock:
                if completed or timer is page_timer:
                    return
                timer.cancel()
                timer = page_timer
                logging.info("WebView2 initialized in %.0f ms.", (time.monotonic() - started) * 1000)
                timer.start()

        # Unlike the initial window, a child can already be loading when
        # create_window returns. Subscribe first, then catch up if it fired.
        target_window.events.before_load += page_started
        if target_window.events.before_load.is_set():
            page_started()
    return timer


def _handle_auxiliary_load_failure(
    coordinator: WindowCoordinator, main_window: object, session_id: str,
) -> None:
    # Reveal the manager before unregistering the last child, or the coordinator
    # would treat the hidden manager as an application that should exit.
    try:
        coordinator.show_main()
    finally:
        coordinator.close_session(session_id, forget_note=True)
        coordinator.unregister(session_id)
    try:
        main_window.run_js("window.desktopNotesShowAuxiliaryLoadFailure?.()")
    except Exception:
        pass


class _MONITORINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", ctypes.wintypes.DWORD),
        ("rcMonitor", ctypes.wintypes.RECT),
        ("rcWork", ctypes.wintypes.RECT),
        ("dwFlags", ctypes.wintypes.DWORD),
    ]


@dataclass(frozen=True)
class _MonitorWorkArea:
    left: int
    top: int
    right: int
    bottom: int
    dpi: int


def _monitor_work_areas() -> list[_MonitorWorkArea]:
    user32 = ctypes.windll.user32
    shcore = ctypes.windll.shcore
    monitors: list[_MonitorWorkArea] = []
    callback_type = ctypes.WINFUNCTYPE(
        ctypes.wintypes.BOOL,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.wintypes.RECT),
        ctypes.wintypes.LPARAM,
    )

    get_monitor_info = user32.GetMonitorInfoW
    get_monitor_info.argtypes = [ctypes.c_void_p, ctypes.POINTER(_MONITORINFO)]
    get_monitor_info.restype = ctypes.wintypes.BOOL
    get_dpi = shcore.GetDpiForMonitor
    get_dpi.argtypes = [
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.POINTER(ctypes.wintypes.UINT),
        ctypes.POINTER(ctypes.wintypes.UINT),
    ]
    get_dpi.restype = ctypes.c_long

    def collect(
        monitor: int,
        _device_context: int,
        _monitor_rect: object,
        _data: int,
    ) -> bool:
        info = _MONITORINFO()
        info.cbSize = ctypes.sizeof(info)
        if get_monitor_info(monitor, ctypes.byref(info)):
            dpi_x = ctypes.wintypes.UINT(96)
            dpi_y = ctypes.wintypes.UINT(96)
            if get_dpi(monitor, 0, ctypes.byref(dpi_x), ctypes.byref(dpi_y)) != 0:
                dpi_x.value = 96
            monitors.append(_MonitorWorkArea(
                info.rcWork.left,
                info.rcWork.top,
                info.rcWork.right,
                info.rcWork.bottom,
                int(dpi_x.value or 96),
            ))
        return True

    callback = callback_type(collect)
    enum_display_monitors = user32.EnumDisplayMonitors
    enum_display_monitors.argtypes = [
        ctypes.c_void_p,
        ctypes.c_void_p,
        callback_type,
        ctypes.wintypes.LPARAM,
    ]
    enum_display_monitors.restype = ctypes.wintypes.BOOL
    enum_display_monitors(None, None, callback, 0)
    if monitors:
        return monitors

    work_area = ctypes.wintypes.RECT()
    user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(work_area), 0)
    return [_MonitorWorkArea(
        work_area.left,
        work_area.top,
        work_area.right,
        work_area.bottom,
        96,
    )]


def _resource_path(relative: str) -> Path:
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[2]))
    return base / relative


def _visible_window_bounds(
    x: int | None,
    y: int | None,
    width: int,
    height: int,
    position_space: str | None = None,
) -> tuple[int | None, int | None, int, int]:
    width = max(MIN_WINDOW_WIDTH, width)
    height = max(MIN_WINDOW_HEIGHT, height)
    if sys.platform != "win32" or x is None or y is None:
        return x, y, width, height

    candidates: list[tuple[float, int, _MonitorWorkArea, int, int]] = []
    for monitor in _monitor_work_areas():
        scale = monitor.dpi / 96
        physical_width = round(width * scale)
        physical_height = round(height * scale)
        interpretations = []
        if position_space in (None, "physical"):
            interpretations.append((x, y))
        if position_space in (None, "logical"):
            interpretations.append((round(x * scale), round(y * scale)))
        for physical_x, physical_y in interpretations:
            overlap_width = max(
                0,
                min(physical_x + physical_width, monitor.right)
                - max(physical_x, monitor.left),
            )
            overlap_height = max(
                0,
                min(physical_y + physical_height, monitor.bottom)
                - max(physical_y, monitor.top),
            )
            overlap = overlap_width * overlap_height
            area = max(1, physical_width * physical_height)
            candidates.append((overlap / area, overlap, monitor, physical_x, physical_y))

    _, _, work_area, physical_x, physical_y = max(
        candidates,
        key=lambda item: (item[0], item[1]),
    )
    scale = work_area.dpi / 96
    max_width = max(MIN_WINDOW_WIDTH, int((work_area.right - work_area.left) / scale))
    max_height = max(MIN_WINDOW_HEIGHT, int((work_area.bottom - work_area.top) / scale))
    width = min(width, max_width)
    height = min(height, max_height)
    physical_width = round(width * scale)
    physical_height = round(height * scale)
    physical_x = max(work_area.left, min(physical_x, work_area.right - physical_width))
    physical_y = max(work_area.top, min(physical_y, work_area.bottom - physical_height))
    return physical_x, physical_y, width, height


def _single_instance() -> tuple[object, object | None] | None:
    if sys.platform != "win32":
        return object(), None
    suffix = _instance_suffix()
    if suffix:
        # Keep the disposable test instance out of an installed app's taskbar group.
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("BittyNote" + suffix)
    create_event = ctypes.windll.kernel32.CreateEventW
    create_event.restype = ctypes.wintypes.HANDLE
    activation_event = create_event(None, False, False, SHOW_MAIN_EVENT_NAME + suffix)
    create_mutex = ctypes.windll.kernel32.CreateMutexW
    create_mutex.restype = ctypes.wintypes.HANDLE
    handle = create_mutex(None, False, SINGLE_INSTANCE_MUTEX_NAME + suffix)
    if not handle or ctypes.windll.kernel32.GetLastError() == 183:
        if activation_event:
            if "--cli-start" not in sys.argv:
                ctypes.windll.kernel32.SetEvent(activation_event)
        if handle:
            ctypes.windll.kernel32.CloseHandle(handle)
        if activation_event:
            ctypes.windll.kernel32.CloseHandle(activation_event)
        return None
    return handle, activation_event


def _watch_for_main_window_requests(
    activation_event: object | None,
    coordinator: WindowCoordinator,
) -> None:
    if sys.platform != "win32" or not activation_event:
        return

    def wait_for_activation() -> None:
        wait_for_single_object = ctypes.windll.kernel32.WaitForSingleObject
        while wait_for_single_object(activation_event, 0xFFFFFFFF) == 0:
            try:
                _handle_activation_request(coordinator)
            except Exception:
                logging.exception("Failed to show the main window after reactivation.")

    watcher = threading.Thread(target=wait_for_activation, daemon=True)
    watcher.start()


def _handle_activation_request(coordinator: WindowCoordinator) -> None:
    coordinator.show_main_if_no_auxiliaries()


def _normalize_window_after_show(
    window: webview.Window,
    state_saver: object,
    width: int,
    height: int,
    x: int | None = None,
    y: int | None = None,
) -> None:
    # WinForms applies the frameless style after its initial size. Resizing once
    # after the native window is shown prevents the removed frame dimensions
    # from being subtracted again on every restart.
    if x is not None and y is not None:
        move_window_to_physical(window, x, y)
    resize_window_without_showing(window, width, height)
    window.events.moved += state_saver.schedule  # type: ignore[attr-defined]
    window.events.resized += state_saver.schedule  # type: ignore[attr-defined]


def _restore_window_from_hidden_start(
    window: webview.Window,
    state_saver: object,
    width: int,
    height: int,
    x: int | None = None,
    y: int | None = None,
    *,
    reveal: bool = True,
) -> None:
    # pywebview's WinForms resize path includes SWP_SHOWWINDOW. Keep all hidden
    # initialization on native no-show operations, then reveal only on purpose.
    window.hide()
    _normalize_window_after_show(window, state_saver, width, height, x, y)
    if reveal:
        window.show()


def _normalize_note_window_after_show(
    window: webview.Window,
    state_saver: NoteWindowStateSaver,
    width: int,
    height: int,
    x: int | None = None,
    y: int | None = None,
) -> None:
    _normalize_window_after_show(window, state_saver, width, height, x, y)
    state_saver.flush()


def _allow_system_shutdown(_sender: object, args: object) -> None:
    """Undo pywebview's generic cancellation for a WinForms session shutdown."""
    if str(getattr(args, "CloseReason", "")) == "WindowsShutDown":
        setattr(args, "Cancel", False)


def _restore_open_note_windows(
    bridge: DesktopBridge,
    coordinator: WindowCoordinator,
) -> list[str]:
    try:
        names = getattr(bridge, "_startup_names", None)
        if names is None:
            names = [note["name"] for note in bridge.list_notes()]
        else:
            bridge._startup_names = None
        return coordinator.restore_auxiliaries(names)
    except Exception:
        logging.exception("Failed to restore auxiliary note windows.")
        return []


def main() -> None:
    store_package = is_store_package()
    executable_dir = Path(sys.executable).parent
    velopack_build = (
        not store_package and getattr(sys, "frozen", False)
        and (executable_dir / "sq.version").is_file()
        and (executable_dir.parent / "Update.exe").is_file()
    )
    if not store_package:
        velopack.App().set_auto_apply_on_startup(
            velopack_build and _auto_update_enabled_on_startup()
        ).run()
    instance_handles = _single_instance()
    if instance_handles is None:
        return
    instance, activation_event = instance_handles

    _configure_logging()
    default_notes = documents_directory() / "Bitty-Note"
    config_store = ConfigStore(local_config_path(), default_notes)
    config = config_store.config
    set_language(config.effective_language)
    # Developer and portable launches share preferences with installed builds.
    # They must not redirect an existing login entry to a temporary executable.
    installed = store_package or (velopack_build and not (executable_dir.parent / ".portable").exists())
    if installed and config.autostart:
        try:
            set_autostart(True)
        except Exception:
            logging.exception("Failed to refresh the Bitty autostart entry.")
    Path(config.save_dir).mkdir(parents=True, exist_ok=True)
    x, y, width, height = _visible_window_bounds(
        config.window_x,
        config.window_y,
        config.window_width,
        config.window_height,
        config.window_position_space,
    )
    index = _resource_path("dist/web/index.html")
    if not index.is_file():
        raise RuntimeError("Web assets are missing. Run npm run build first.")

    coordinator = WindowCoordinator(config_store)
    update_service = UpdateService(
        config_store,
        store_package=store_package,
        runtime=coordinator,
        session_locked=is_session_locked,
    )
    bridge = DesktopBridge(
        config_store,
        coordinator,
        update_service=update_service,
    )
    window = webview.create_window(
        text("Bitty", "小记"),
        str(index),
        js_api=javascript_api(bridge),
        width=width,
        height=height,
        x=None,
        y=None,
        min_size=(MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT),
        frameless=True,
        easy_drag=False,
        on_top=False,
        hidden=True,
        confirm_close=False,
        background_color="#fffdf5",
    )
    bridge.attach_window(window)
    state_saver = WindowStateSaver(window, config_store)
    coordinator.register(
        WindowSession(
            "main",
            "main",
            window,
            bridge,
            state_saver=state_saver,
        ),
        refresh_titles=False,
    )

    def wire_window(
        target_window: webview.Window,
        target_bridge: DesktopBridge,
        target_state_saver: WindowStateSaver | NoteWindowStateSaver,
        target_width: int,
        target_height: int,
        *,
        track_position: bool,
        reveal_on_shown: bool = True,
        already_shown: bool = False,
        unregister_session: str | None = None,
        target_x: int | None = None,
        target_y: int | None = None,
    ) -> None:
        shown_initialized = False

        def on_shown() -> None:
            nonlocal shown_initialized
            if shown_initialized:
                return
            shown_initialized = True
            enable_taskbar_minimize(target_window)
            if track_position:
                _restore_window_from_hidden_start(
                    target_window,
                    target_state_saver,
                    target_width,
                    target_height,
                    x,
                    y,
                    reveal=reveal_on_shown,
                )
            else:
                _normalize_note_window_after_show(
                    target_window,
                    target_state_saver,  # type: ignore[arg-type]
                    target_width,
                    target_height,
                    target_x,
                    target_y,
                )
            if sys.platform == "win32":
                target_window.native.FormClosing += _allow_system_shutdown

        if already_shown:
            on_shown()
        else:
            target_window.events.shown += on_shown
        close_request_lock = threading.Lock()
        close_request_pending = False

        def request_page_close() -> None:
            nonlocal close_request_pending
            try:
                target_window.run_js("window.desktopNotesRequestClose?.()")
            finally:
                def clear_pending() -> None:
                    nonlocal close_request_pending
                    with close_request_lock:
                        close_request_pending = False

                reset_timer = threading.Timer(1.0, clear_pending)
                reset_timer.daemon = True
                reset_timer.start()

        def on_closing() -> bool | None:
            nonlocal close_request_pending
            if target_bridge.allow_close:
                target_state_saver.flush()
                return None
            coordinator.begin_close_request(target_bridge.session_id)
            with close_request_lock:
                if not close_request_pending:
                    close_request_pending = True
                    request_timer = threading.Timer(0.05, request_page_close)
                    request_timer.daemon = True
                    request_timer.start()
            return False

        target_window.events.closing += on_closing
        if unregister_session is not None:
            target_window.events.closed += lambda: coordinator.unregister(unregister_session)

    wire_window(
        window,
        bridge,
        state_saver,
        width,
        height,
        track_position=True,
        reveal_on_shown=False,
    )

    def create_auxiliary(
        session_id: str,
        note_name: str,
        requested_width: int,
        requested_height: int,
        requested_x: int,
        requested_y: int,
        requested_position_space: str | None,
    ) -> None:
        note_x, note_y, note_width, note_height = _visible_window_bounds(
            requested_x,
            requested_y,
            requested_width,
            requested_height,
            requested_position_space,
        )
        note_bridge = DesktopBridge(
            config_store,
            coordinator,
            session_id=session_id,
            window_role="note",
            initial_note=note_name,
            update_service=update_service,
        )
        note_window = webview.create_window(
            Path(note_name).stem,
            str(index),
            js_api=javascript_api(note_bridge),
            width=note_width,
            height=note_height,
            # Bounds have already been converted to physical desktop pixels.
            # Apply them after creation so pywebview cannot scale them again.
            x=None,
            y=None,
            min_size=(MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT),
            frameless=True,
            easy_drag=False,
            on_top=False,
            hidden=True,
            confirm_close=False,
            background_color="#fffdf5",
        )
        note_bridge.attach_window(note_window)
        note_state_saver = NoteWindowStateSaver(
            note_window, coordinator, session_id
        )
        coordinator.register(WindowSession(
            session_id,
            "note",
            note_window,
            note_bridge,
            note_name,
            note_state_saver,
            loading=True,
        ))
        try:
            wire_window(
                note_window,
                note_bridge,
                note_state_saver,
                note_width,
                note_height,
                track_position=False,
                already_shown=True,
                unregister_session=session_id,
                target_x=note_x,
                target_y=note_y,
            )

            def load_failed() -> None:
                _handle_auxiliary_load_failure(coordinator, window, session_id)

            _show_window_when_ready(
                note_window, note_bridge, load_failed,
                runtime_timeout_seconds=NOTE_RUNTIME_TIMEOUT_SECONDS,
                on_ready=lambda: coordinator.mark_ready(session_id),
            )
            install_webview_recovery(note_window, note_bridge.window_failed)
        except Exception:
            try:
                coordinator.close_session(session_id, forget_note=True)
            except Exception:
                pass
            coordinator.unregister(session_id)
            raise

    coordinator.set_auxiliary_factory(create_auxiliary)
    command_idle = None

    def restore_notes_or_show_main() -> None:
        nonlocal command_idle
        install_webview_recovery(window)
        if not _restore_open_note_windows(bridge, coordinator):
            if "--cli-start" in sys.argv:
                # Avoid flashing the home page on cold open. Recover if the
                # initiating client died or its target couldn't be opened.
                fallback = threading.Timer(5, coordinator.show_main_if_no_auxiliaries)
                fallback.daemon = True
                fallback.start()
            else:
                coordinator.show_main()
        if sys.platform == "win32":
            command_idle = start_server(lambda request: dispatch(coordinator, request))
        _watch_for_main_window_requests(activation_event, coordinator)
        if velopack_build:
            update_service.start()

    def main_failed() -> None:
        bridge.allow_close = True
        try:
            if sys.platform == "win32":
                ctypes.windll.user32.MessageBoxW(
                    None, text(
                        "Bitty couldn't start. Reopen the app or repair Microsoft Edge WebView2.",
                        "小记启动失败，请重新打开应用或修复 Microsoft Edge WebView2。",
                    ), text("Bitty", "小记"), 0x10,
                )
        finally:
            window.destroy()

    _show_window_when_ready(
        window, bridge, main_failed, runtime_timeout_seconds=FIRST_RUNTIME_TIMEOUT_SECONDS,
        on_ready=restore_notes_or_show_main, reveal_window=False,
    )
    window.events.shown += lambda: install_webview_recovery(window, bridge.window_failed)
    webview.start(gui="edgechromium", debug=False, private_mode=True)
    if command_idle is not None:
        command_idle.wait(3)
    update_service.stop()

    if sys.platform == "win32" and isinstance(instance, int):
        ctypes.windll.kernel32.CloseHandle(instance)
    if sys.platform == "win32" and isinstance(activation_event, int):
        ctypes.windll.kernel32.CloseHandle(activation_event)


if __name__ == "__main__":
    main()
