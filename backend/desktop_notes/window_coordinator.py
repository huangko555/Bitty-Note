from __future__ import annotations

import json
import logging
import re
import threading
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from .config import ConfigStore
from .errors import UserVisibleError
from .i18n import text
from .models import OpenedNote
from .repository import NotesRepository
from .platform_windows import focus_window, is_window_on_screen
from .updates import UpdateRestartState


AuxiliaryFactory = Callable[
    [str, str, int, int, int, int, str | None],
    None,
]


@dataclass
class WindowSession:
    session_id: str
    role: str
    window: Any
    bridge: Any
    note_name: str | None = None
    state_saver: Any = None
    update_ready: bool = False
    loading: bool = False
    initialized: threading.Event = field(default_factory=threading.Event)
    closed: threading.Event = field(default_factory=threading.Event)


class WindowCoordinator:
    """Owns cross-window invariants while each webview keeps its own UI state."""

    def __init__(self, config_store: ConfigStore):
        self.config_store = config_store
        self._sessions: dict[str, WindowSession] = {}
        self._focus_editor: set[str] = set()
        self._note_owners: dict[str, str] = {}
        self._reservations: dict[str, str] = {}
        self._create_auxiliary: AuxiliaryFactory | None = None
        self._lock = threading.RLock()
        self.repository = self._new_repository()
        self._main_visible = False
        self._main_close_request_pending = False
        self._cascade_index = 0

    def _new_repository(self) -> NotesRepository:
        # Use one lock for name allocation and the ownership map. A reserved
        # window must keep its identity even when an external editor removes its file.
        return NotesRepository(
            Path(self.config_store.config.save_dir),
            reserved_names=lambda: self._note_owners.keys() | self._reservations.keys(),
            lock=self._lock,
        )

    def set_auxiliary_factory(
        self,
        factory: AuxiliaryFactory,
    ) -> None:
        self._create_auxiliary = factory

    def register(self, session: WindowSession, *, refresh_titles: bool = True) -> None:
        with self._lock:
            self._sessions[session.session_id] = session
            if not session.loading:
                session.initialized.set()
            if session.note_name:
                key = self._key(session.note_name)
                self._reservations.pop(key, None)
                self._note_owners[key] = session.session_id
        if refresh_titles:
            self.refresh_titles(session.session_id)

    def mark_ready(self, session_id: str) -> None:
        with self._lock:
            session = self._sessions.get(session_id)
            if session is not None:
                session.loading = False
                session.initialized.set()

    def note_windows(self) -> list[WindowSession]:
        with self._lock:
            return list(self._auxiliary_sessions_locked())

    def note_window(self, name: str) -> WindowSession | None:
        with self._lock:
            owner = self._note_owners.get(self._key(name))
            session = self._sessions.get(owner) if owner else None
            return session if session and session.role == "note" else None

    def unregister(self, session_id: str) -> None:
        close_main: WindowSession | None = None
        with self._lock:
            self._focus_editor.discard(session_id)
            session = self._sessions.pop(session_id, None)
            if session:
                session.closed.set()
                session.initialized.set()
            if session and session.note_name:
                key = self._key(session.note_name)
                if self._note_owners.get(key) == session_id:
                    self._note_owners.pop(key, None)
            if (
                session is not None
                and session.role != "main"
                and not self._auxiliary_sessions_locked()
                and not self._reservations
                and not self._main_visible
            ):
                close_main = self._main_session_locked()
        if close_main is not None:
            close_main.bridge.allow_close = True
            close_main.window.destroy()

    def acquire_note(self, session_id: str, name: str) -> bool:
        focus: WindowSession | None = None
        with self._lock:
            key = self._key(name)
            session = self._sessions.get(session_id)
            if session is None and self._reservations.get(key) == session_id:
                return True
            if session is None:
                raise RuntimeError("Window session is not registered")
            owner_id = self._note_owners.get(key) or self._reservations.get(key)
            if owner_id is not None and owner_id != session_id and owner_id not in self._sessions:
                return False
            if owner_id is not None and owner_id != session_id:
                focus = self._sessions.get(owner_id)
            else:
                if session.note_name == name:
                    return True
                if session.note_name:
                    self._note_owners.pop(self._key(session.note_name), None)
                session.note_name = name
                self._note_owners[key] = session_id
        if focus is not None:
            self._focus(focus)
            return False
        self.refresh_titles(session_id)
        return True

    def switch_note(
        self, session_id: str, current: str, action: Callable[[], OpenedNote],
    ) -> OpenedNote | None:
        """Read/create first, then transfer ownership without closing the native window."""
        with self._lock:
            session = self._sessions.get(session_id)
            if not session or session.role != "note" or session.note_name != current:
                raise UserVisibleError(text("The active note changed.", "当前便签已经切换。"))
            target = action()
            key = self._key(target.name)
            owner_id = self._note_owners.get(key) or self._reservations.get(key)
            if owner_id and owner_id != session_id:
                focus = self._sessions.get(owner_id)
            else:
                self._note_owners.pop(self._key(current), None)
                self._note_owners[key] = session_id
                session.note_name = target.name
                session.bridge.initial_note = target.name
                try:
                    self._move_saved_size_locked(current, target.name, keep_old_size=True)
                except OSError:
                    logging.warning("Could not persist switched note bounds.")
                focus = None
        if owner_id and owner_id != session_id:
            if focus:
                self._focus(focus)
            return None
        self.refresh_titles(session_id)
        self._refresh_main_home()
        return target

    def move_storage(self, action: Callable[[], Any]) -> Any:
        with self._lock:
            self.ensure_storage_can_move()
            result = action()
            self.repository = self._new_repository()
            return result

    def take_editor_focus(self, session_id: str) -> bool:
        with self._lock:
            focus = session_id in self._focus_editor
            self._focus_editor.discard(session_id)
            return focus

    def release_note(self, session_id: str) -> None:
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None or session.note_name is None or session.role != "main":
                return
            self._note_owners.pop(self._key(session.note_name), None)
            session.note_name = None

    def open_auxiliary(
        self,
        name: str,
        source_session_id: str | None = None,
        *,
        focus_editor: bool = False,
    ) -> dict[str, str]:
        return self._open_auxiliary(name, source_session_id=source_session_id, focus_editor=focus_editor)

    def restore_auxiliaries(self, existing_names: list[str]) -> list[str]:
        existing_by_key = {self._key(name): name for name in existing_names}
        with self._lock:
            saved_windows = dict(self.config_store.config.open_note_windows)
        restored: list[str] = []
        for stored_name, bounds in saved_windows.items():
            name = existing_by_key.get(self._key(stored_name))
            if name is None:
                continue
            try:
                result = self._open_auxiliary(
                    name,
                    (
                        bounds["width"],
                        bounds["height"],
                        bounds["x"],
                        bounds["y"],
                        "logical",
                    ),
                )
            except Exception:
                logging.exception("Failed to restore note window %s.", name)
                continue
            if result["status"] == "opened":
                restored.append(name)
        return restored

    def _open_auxiliary(
        self,
        name: str,
        restored_bounds: tuple[int, int, int, int, str | None] | None = None,
        *,
        source_session_id: str | None = None,
        focus_editor: bool = False,
    ) -> dict[str, str]:
        factory = self._create_auxiliary
        if factory is None:
            raise RuntimeError("Auxiliary window factory is not ready")

        focus: WindowSession | None = None
        session_id = uuid.uuid4().hex
        with self._lock:
            key = self._key(name)
            owner_id = self._note_owners.get(key) or self._reservations.get(key)
            if owner_id is not None:
                focus = self._sessions.get(owner_id)
            else:
                self._reservations[key] = session_id
                if focus_editor:
                    self._focus_editor.add(session_id)
                if restored_bounds is None:
                    width, height = self._saved_size_locked(name)
                    x, y = self._next_position_locked(source_session_id)
                    position_space = "logical"
                else:
                    width, height, x, y, position_space = restored_bounds
        if owner_id is not None:
            if focus is not None:
                self._focus(focus)
            return {"status": "focused"}

        try:
            factory(session_id, name, width, height, x, y, position_space)
        except Exception:
            with self._lock:
                key = self._key(name)
                self._focus_editor.discard(session_id)
                if self._reservations.get(key) == session_id:
                    self._reservations.pop(key, None)
            raise
        return {"status": "opened"}

    def request_note_rename(self, name: str) -> dict[str, str]:
        with self._lock:
            key = self._key(name)
            owner_id = self._note_owners.get(key) or self._reservations.get(key)
            owner = self._sessions.get(owner_id) if owner_id is not None else None
        if owner is None:
            return {"status": "available" if owner_id is None else "focused"}

        if owner.loading:
            return {"status": "focused"}
        self._focus(owner)
        try:
            owner.window.run_js("window.desktopNotesBeginRename?.()")
        except Exception:
            pass
        return {"status": "focused"}

    def rename_note(
        self,
        session_id: str,
        old_name: str,
        requested_name: str,
        action: Callable[[], Any],
    ) -> Any:
        focus: WindowSession | None = None
        with self._lock:
            key = self._key(old_name)
            owner_id = self._note_owners.get(key) or self._reservations.get(key)
            busy = owner_id is not None and owner_id != session_id
            if busy:
                focus = self._sessions.get(owner_id)
            else:
                result = action()
                new_name = result.name
                if owner_id == session_id:
                    session = self._sessions[session_id]
                    self._note_owners.pop(self._key(old_name), None)
                    session.note_name = new_name
                    if session.role == "note":
                        session.bridge.initial_note = new_name
                    self._note_owners[self._key(new_name)] = session_id
                try:
                    self._move_saved_size_locked(old_name, new_name)
                except OSError:
                    logging.warning("Could not persist renamed note bounds.")
        if busy:
            if focus is not None:
                self._focus(focus)
            raise UserVisibleError(text(
                "Rename it in its open window.",
                "请在已打开的窗口中重命名。",
            ))
        self.refresh_titles(session_id)
        self._refresh_main_home()
        return result

    def run_note_action(self, session_id: str, name: str, action: Callable[[], Any]) -> Any:
        focus: WindowSession | None = None
        with self._lock:
            key = self._key(name)
            owner_id = self._note_owners.get(key) or self._reservations.get(key)
            if owner_id is None or owner_id == session_id:
                return action()
            focus = self._sessions.get(owner_id)
        if focus is not None:
            self._focus(focus)
        raise UserVisibleError(text(
            "Close its other window first.",
            "请先关闭这条记录的其他窗口。",
        ))

    def ensure_storage_can_move(self) -> None:
        with self._lock:
            if not self._auxiliary_sessions_locked() and not self._reservations:
                return
        raise UserVisibleError(text(
            "Close the separate note windows before changing the storage folder.",
            "更改保存目录前，请先关闭独立记录窗口。",
        ))

    def close_session(self, session_id: str, *, forget_note: bool = False) -> None:
        destroy: WindowSession | None = None
        hide: WindowSession | None = None
        with self._lock:
            session = self._sessions.get(session_id)
        if session is None:
            return
        # The state saver also calls back into this coordinator. Never acquire
        # its lock while holding ours: the background save uses the reverse order.
        if session.state_saver is not None:
            session.state_saver.flush()
            if session.role != "main":
                session.state_saver.stop()
        with self._lock:
            if self._sessions.get(session_id) is not session:
                return
            if session.role != "main":
                destroy = session
                if session.note_name:
                    preserve_for_restart = (
                        not forget_note
                        and not self._main_visible
                        and (
                            self._main_close_request_pending
                            or (
                                len(self._auxiliary_sessions_locked()) == 1
                                and not self._reservations
                            )
                        )
                    )
                    if not preserve_for_restart:
                        try:
                            self._remove_open_window_locked(session.note_name)
                        except OSError as error:
                            logging.warning(
                                "Could not clear saved note window state (%s).", type(error).__name__,
                            )
            else:
                self._main_close_request_pending = False
                if self._auxiliary_sessions_locked() or self._reservations:
                    self._main_visible = False
                    hide = session
                else:
                    destroy = session
        if destroy is not None:
            destroy.bridge.allow_close = True
            destroy.window.destroy()
            return
        if hide is not None:
            hide.window.hide()

    def begin_close_request(self, session_id: str) -> None:
        """Record a manager close before its asynchronous page save completes."""
        with self._lock:
            session = self._sessions.get(session_id)
            if (
                session is not None
                and session.role == "main"
                and (self._auxiliary_sessions_locked() or self._reservations)
            ):
                self._main_visible = False
                self._main_close_request_pending = True

    def show_main(self) -> None:
        with self._lock:
            main = self._main_session_locked()
            self._main_visible = True
            self._main_close_request_pending = False
        self._reveal_main(main)

    def show_main_if_no_auxiliaries(self) -> None:
        with self._lock:
            if self._auxiliary_sessions_locked() or self._reservations:
                return
            main = self._main_session_locked()
            self._main_visible = True
            self._main_close_request_pending = False
        self._reveal_main(main)

    def _reveal_main(self, main: WindowSession) -> None:
        try:
            main.window.show()
            main.window.run_js("window.desktopNotesShowHome?.()")
            self._focus(main)
        except Exception:
            with self._lock:
                self._main_visible = False
            raise

    def cancel_app_close(self, session_id: str) -> None:
        with self._lock:
            session = self._sessions.get(session_id)
            if session is not None and session.role == "main":
                self._main_visible = True
                self._main_close_request_pending = False

    def set_update_ready(self, session_id: str, ready: bool) -> None:
        with self._lock:
            session = self._sessions.get(session_id)
            if session is not None:
                session.update_ready = bool(ready)

    def update_restart_state(self) -> UpdateRestartState:
        with self._lock:
            sessions = list(self._sessions.values())
            all_saved = bool(sessions) and not self._reservations and all(
                session.update_ready and not session.loading for session in sessions
            )
        return UpdateRestartState(
            all_windows_saved=all_saved,
            all_windows_invisible=bool(sessions) and all(
                not is_window_on_screen(session.window) for session in sessions
            ),
        )

    def prepare_update_restart(self, allow_visible: bool) -> bool:
        state = self.update_restart_state()
        if not state.all_windows_saved:
            return False
        if not allow_visible and not state.all_windows_invisible:
            return False
        with self._lock:
            savers = [
                session.state_saver
                for session in self._sessions.values()
                if session.state_saver is not None
            ]
        for saver in savers:
            saver.flush()
        state = self.update_restart_state()
        return state.all_windows_saved and (
            allow_visible or state.all_windows_invisible
        )

    def notify_preferences(self, source_id: str) -> None:
        config = self.config_store.config
        preferences = {key: getattr(config, key) for key in (
            "editor_font", "editor_font_size", "heading_divider",
            "editor_highlight_color", "text_highlight_color", "theme", "compact_list",
        )}
        preferences.update(language=config.effective_language, language_preference=config.language)
        with self._lock:
            windows = [
                session.window for session in self._sessions.values()
                if session.session_id != source_id
            ]
        for window in windows:
            try:
                window.run_js(f"window.desktopNotesPreferences?.({json.dumps(preferences)})")
            except Exception:
                logging.debug("Window closed before preferences could refresh.")

    def notify_update_state_changed(self) -> None:
        with self._lock:
            windows = [session.window for session in self._sessions.values()]
        for window in windows:
            try:
                window.run_js("window.desktopNotesRefreshUpdateState?.()")
            except Exception:
                pass

    def refresh_titles(self, session_id: str | None = None) -> None:
        with self._lock:
            sessions = [
                session for session in self._sessions.values()
                if session_id is None or session.session_id == session_id
            ]
            app_title = text("Bitty", "小记")
            titles = []
            for session in sessions:
                if session.role == "main":
                    title = app_title
                else:
                    title = self._display_name(session.note_name) if session.note_name else app_title
                titles.append((session.window, title))
        for window, title in titles:
            try:
                window.set_title(title)
            except Exception:
                pass

    def saved_size(self, name: str) -> tuple[int, int]:
        with self._lock:
            return self._saved_size_locked(name)

    def save_size(self, name: str, width: int, height: int) -> None:
        with self._lock:
            sizes = dict(self.config_store.config.note_window_sizes)
            existing_key = self._stored_key_locked(sizes, name)
            if existing_key is not None and existing_key != name:
                sizes.pop(existing_key, None)
            sizes[name] = {"width": width, "height": height}
            self.config_store.update(note_window_sizes=sizes)

    def save_window_state(
        self,
        name: str,
        x: int,
        y: int,
        width: int,
        height: int,
    ) -> None:
        with self._lock:
            sizes = dict(self.config_store.config.note_window_sizes)
            windows = dict(self.config_store.config.open_note_windows)
            existing_size_key = self._stored_key_locked(sizes, name)
            if existing_size_key is not None and existing_size_key != name:
                sizes.pop(existing_size_key, None)
            existing_window_key = self._stored_key_locked(windows, name)
            if existing_window_key is not None and existing_window_key != name:
                windows.pop(existing_window_key, None)
            sizes[name] = {"width": width, "height": height}
            windows[name] = {
                "x": x,
                "y": y,
                "width": width,
                "height": height,
            }
            self.config_store.update(
                note_window_sizes=sizes,
                open_note_windows=windows,
            )

    def save_session_window_state(
        self, session_id: str, x: int, y: int, width: int, height: int,
    ) -> None:
        with self._lock:
            session = self._sessions.get(session_id)
            if session is not None and session.note_name is not None:
                self.save_window_state(session.note_name, x, y, width, height)

    def reconcile_saved_sizes(self, existing_names: list[str]) -> None:
        existing = {self._key(name) for name in existing_names}
        with self._lock:
            open_names = set(self._note_owners) | set(self._reservations)
            sizes = self.config_store.config.note_window_sizes
            cleaned = {
                name: size
                for name, size in sizes.items()
                if self._key(name) in existing or self._key(name) in open_names
            }
            windows = self.config_store.config.open_note_windows
            cleaned_windows = {
                name: bounds
                for name, bounds in windows.items()
                if self._key(name) in existing or self._key(name) in open_names
            }
            changes: dict[str, Any] = {}
            if cleaned != sizes:
                changes["note_window_sizes"] = cleaned
            if cleaned_windows != windows:
                changes["open_note_windows"] = cleaned_windows
            if changes:
                self.config_store.update(**changes)

    def note_name(self, session_id: str) -> str | None:
        with self._lock:
            session = self._sessions.get(session_id)
            return session.note_name if session else None

    def _saved_size_locked(self, name: str) -> tuple[int, int]:
        sizes = self.config_store.config.note_window_sizes
        stored_key = self._stored_key_locked(sizes, name)
        if stored_key is None:
            return 350, 530
        size = sizes[stored_key]
        return size["width"], size["height"]

    def _move_saved_size_locked(
        self, old_name: str, new_name: str, *, keep_old_size: bool = False,
    ) -> None:
        sizes = dict(self.config_store.config.note_window_sizes)
        stored_key = self._stored_key_locked(sizes, old_name)
        windows = dict(self.config_store.config.open_note_windows)
        stored_window_key = self._stored_key_locked(windows, old_name)
        changes: dict[str, Any] = {}
        if stored_key is not None:
            size = sizes[stored_key] if keep_old_size else sizes.pop(stored_key)
            sizes[new_name] = size
            changes["note_window_sizes"] = sizes
        if stored_window_key is not None:
            bounds = windows.pop(stored_window_key)
            windows[new_name] = bounds
            changes["open_note_windows"] = windows
        if changes:
            self.config_store.update(**changes)

    def _remove_open_window_locked(self, name: str) -> None:
        windows = dict(self.config_store.config.open_note_windows)
        stored_key = self._stored_key_locked(windows, name)
        if stored_key is None:
            return
        windows.pop(stored_key)
        self.config_store.update(open_note_windows=windows)

    def _next_position_locked(
        self,
        source_session_id: str | None = None,
    ) -> tuple[int, int]:
        source = self._sessions.get(source_session_id or "")
        if source is None:
            source = self._main_session_locked()
        offset = 24 * ((self._cascade_index % 8) + 1)
        self._cascade_index += 1
        return (
            int(getattr(source.window, "x", 40)) + offset,
            int(getattr(source.window, "y", 40)) + offset,
        )

    def _main_session_locked(self) -> WindowSession:
        return next(session for session in self._sessions.values() if session.role == "main")

    def _auxiliary_sessions_locked(self) -> list[WindowSession]:
        return [session for session in self._sessions.values() if session.role != "main"]

    def _refresh_main_home(self) -> None:
        with self._lock:
            main = self._sessions.get("main")
            if main is None:
                return
        try:
            main.window.run_js("window.desktopNotesRefreshHome?.()")
        except Exception:
            pass

    @staticmethod
    def _focus(session: WindowSession) -> None:
        if session.loading:
            return
        try:
            focus_window(session.window)
        except Exception:
            pass

    @staticmethod
    def _stored_key_locked(sizes: dict[str, Any], name: str) -> str | None:
        key = name.casefold()
        return next((stored for stored in sizes if stored.casefold() == key), None)

    @staticmethod
    def _key(name: str) -> str:
        return name.casefold()

    @staticmethod
    def _display_name(name: str | None) -> str:
        return re.sub(r"\.md$", "", name or "", flags=re.IGNORECASE)
