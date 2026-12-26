from __future__ import annotations

import logging
import threading
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable

import webview

from . import __version__, agent_setup
from .config import (
    LANGUAGE_PREFERENCES,
    ConfigStore,
    validate_editor_highlight_color,
    validate_editor_preferences,
    validate_text_highlight_color,
)
from .errors import UserVisibleError
from .fonts import list_system_fonts
from .i18n import set_language as set_backend_language, text
from .models import NoteSummary, OpenedNote
from .platform_windows import (
    is_window_topmost,
    open_directory,
    open_file,
    send_file_to_trash,
    set_autostart,
    set_window_topmost,
    start_window_interaction,
    update_window_interaction,
    window_logical_bounds,
)
from .repository import NotesRepository
from .storage import StorageManager
from .updates import PROJECT_URL, UpdateService
from .window_coordinator import WindowCoordinator


class DesktopBridge:
    """Small interface exposed to JavaScript; filesystem details stay behind it."""

    def __init__(
        self,
        config_store: ConfigStore,
        coordinator: WindowCoordinator | None = None,
        *,
        session_id: str = "main",
        window_role: str = "main",
        initial_note: str | None = None,
        update_service: UpdateService | None = None,
    ):
        self.config_store = config_store
        self.coordinator = coordinator
        self.session_id = session_id
        self.window_role = window_role
        self.initial_note = initial_note
        self._repository = coordinator.repository if coordinator else NotesRepository(
            Path(config_store.config.save_dir),
        )
        self._storage = StorageManager(config_store, send_file_to_trash)
        self._config_recovered = config_store.recovered
        self._startup_names: list[str] | None = None
        self._updates = update_service or UpdateService(config_store)
        self._window: webview.Window | None = None
        self._window_interaction = None
        self._lock = threading.RLock()
        self._startup_lock = threading.Lock()
        self._window_ready = False
        self._window_failed = False
        self._window_failure_stage: str | None = None
        self._window_failed_callback: Callable[[str], None] | None = None
        self._window_ready_callback: Callable[[], None] | None = None
        self._always_on_top = False
        self._checked_file = None
        self.allow_close = False

    def attach_window(self, window: webview.Window) -> None:
        self._window = window

    def _set_window_ready_callback(self, callback: Callable[[], None]) -> None:
        with self._startup_lock:
            if self._window_failed:
                return
            if not self._window_ready:
                self._window_ready_callback = callback
                return
        callback()

    def _set_window_failed_callback(self, callback: Callable[[str], None]) -> None:
        with self._startup_lock:
            self._window_failed_callback = callback
            stage = self._window_failure_stage
        if stage is not None:
            callback(stage)

    def _cancel_window_startup(self) -> None:
        with self._startup_lock:
            self._window_failed = True
            self._window_ready_callback = None
            self._window_failed_callback = None

    def window_failed(self, stage: str = "frontend") -> bool:
        with self._startup_lock:
            if self._window_ready or self._window_failed:
                return False
            self._window_failed = True
            self._window_failure_stage = stage if stage in {
                "frontend", "bootstrap", "note", "navigation", "webview", "renderer", "timeout",
            } else "frontend"
            self._window_ready_callback = None
            callback = self._window_failed_callback
            self._window_failed_callback = None
        if callback is not None:
            callback(self._window_failure_stage)
        return True

    def window_ready(self, note_name: str | None = None) -> None:
        with self._startup_lock:
            if self._window_failed:
                return
            if self.window_role == "note" and (
                not isinstance(note_name, str)
                or not self.initial_note
                or note_name.casefold() != self.initial_note.casefold()
            ):
                raise UserVisibleError(text(
                    "The loaded note does not match this window.",
                    "加载的便签与此窗口不匹配。",
                ))
            self._window_ready = True
            callback = self._window_ready_callback
            self._window_ready_callback = None
            self._window_failed_callback = None
        if callback is not None:
            callback()

    def bootstrap(self) -> dict[str, Any]:
        with self._lock:
            update_result = (
                self._updates.consume_result() if self.window_role == "main" else None
            )
            initial_note_data = None
            if self.window_role == "note":
                if not self.initial_note:
                    raise UserVisibleError(text("No note was requested.", "未指定要打开的便签。"))
                opened_note = self._repository.open_note(self.initial_note)
                if self.coordinator is not None and not self.coordinator.acquire_note(
                    self.session_id, opened_note.name
                ):
                    raise UserVisibleError(text("This note is already open.", "此便签已在其他窗口打开。"))
                initial_note_data = self._opened(opened_note)
                notes = []
            else:
                notes = self._ordered_notes()
                self._startup_names = [note.name for note in notes]
                if self.coordinator is not None:
                    self.coordinator.reconcile_saved_sizes([note.name for note in notes])
            preferences = self.config_store.config
            config = preferences.to_dict()
            config.update(language=preferences.effective_language, language_preference=preferences.language)
            config["always_on_top"] = self._always_on_top
            return {
                "config": config,
                "notes": self._summaries(notes),
                "focus_editor": bool(self.coordinator and self.coordinator.take_editor_focus(self.session_id)),
                "config_recovered": self._config_recovered,
                "system_fonts": list_system_fonts(),
                "app_version": __version__,
                "update_state": self._updates.state(),
                "update_result": update_result,
                "window_role": self.window_role,
                "initial_note": self.initial_note,
                "initial_note_data": initial_note_data,
            }

    def _opened(self, note: OpenedNote) -> dict[str, Any]:
        return {
            **note.to_dict(),
            "reading_position": self.config_store.config.reading_positions.get(note.name, 0),
        }

    def _notify_preferences(self) -> None:
        if self.coordinator:
            self.coordinator.notify_preferences(self.session_id)

    def set_appearance(self, theme: str, compact_list: bool) -> None:
        if theme not in ("light", "dark", "system") or not isinstance(compact_list, bool):
            raise ValueError("Unsupported appearance")
        self.config_store.update(theme=theme, compact_list=compact_list)
        self._notify_preferences()

    def set_reading_position(self, name: str, offset: int) -> None:
        if self.initial_note != name or type(offset) is not int or not 0 <= offset < 2**31:
            return

        def update(config):
            positions = dict(config.reading_positions)
            positions.pop(name, None)
            if offset:
                positions[name] = offset
            return {"reading_positions": dict(list(positions.items())[-250:])}

        self.config_store.modify(update)

    def set_language(self, language: str) -> dict[str, str]:
        preference = language if language in LANGUAGE_PREFERENCES else "system"
        updated = self.config_store.update(language=preference)
        resolved = set_backend_language(updated.effective_language)
        self._notify_preferences()
        if self.coordinator is not None:
            self.coordinator.refresh_titles()
        else:
            self._require_window().set_title(text("Bitty", "小记"))
        return {"language": resolved}

    def get_update_state(self) -> dict[str, str | int | None]:
        return self._updates.state()

    def check_update(self, force: bool = False) -> dict[str, str | int | None]:
        return self._updates.check(force)

    def install_update(self) -> dict[str, str | int | None]:
        return self._updates.install()

    def set_auto_update(self, enabled: bool) -> dict[str, bool]:
        return self._updates.set_auto_update(enabled)

    def set_update_ready(self, ready: bool) -> None:
        if self.coordinator is not None:
            self.coordinator.set_update_ready(self.session_id, ready)

    def open_project_homepage(self) -> None:
        import webbrowser

        if not webbrowser.open(PROJECT_URL):
            raise UserVisibleError(
                text(
                    "Couldn't open the GitHub project page.",
                    "无法打开 GitHub 项目主页。",
                )
            )

    def list_notes(self) -> list[dict[str, Any]]:
        notes = self._ordered_notes()
        if self.coordinator is not None:
            self.coordinator.reconcile_saved_sizes([note.name for note in notes])
        return self._summaries(notes)

    def list_quick_notes(self, current: str) -> list[dict[str, Any]]:
        return self._summaries(self._ordered_notes(exclude=current, limit=5))

    def open_archived_note(self, name: str) -> dict[str, Any]:
        return self._repository.open_archived_note(name).to_dict()

    def _switch(
        self, current: str, action: Callable[[], OpenedNote],
    ) -> dict[str, Any] | None:
        if self.window_role != "note" or current != self.initial_note:
            raise UserVisibleError(text("The active note changed.", "当前便签已切换。"))
        with self._lock:
            if self.coordinator:
                opened = self.coordinator.switch_note(self.session_id, current, action)
            else:
                opened = action()
                self.initial_note = opened.name
            return self._opened(opened) if opened else None

    def switch_note(self, current: str, target: str) -> dict[str, Any] | None:
        return self._switch(current, lambda: self._repository.open_note(target))

    def save_as_note(self, current: str, name: str, revision: str) -> dict[str, Any] | None:
        return self._switch(current, lambda: self._repository.duplicate_note(current, name, revision))

    def save_draft_copy(
        self, current: str, name: str, content: str, has_bom: bool, newline: str,
        background: str, header: str,
    ) -> dict[str, Any] | None:
        return self._switch(current, lambda: self._repository.copy_draft(
            name, content, has_bom, newline, background, header,
        ))

    def legacy_archive_count(self) -> int:
        return len(self._repository.legacy_notes())

    def import_legacy_archive(self) -> None:
        self._repository.import_legacy_archive()

    def list_archived_notes(self) -> list[dict[str, Any]]:
        return [note.to_dict() for note in self._repository.list_archived_notes()]

    def create_note(self, name: str) -> dict[str, Any]:
        return self._repository.create_note(name).to_dict()

    def duplicate_note(self, name: str, requested_name: str) -> dict[str, Any]:
        return self._repository.duplicate_note(name, requested_name).to_dict()

    def rename_note(self, name: str, requested_name: str) -> dict[str, Any]:
        if self.coordinator is None:
            renamed = self._repository.rename_note(name, requested_name)
        else:
            renamed = self.coordinator.rename_note(
                self.session_id,
                name,
                requested_name,
                lambda: self._repository.rename_note(name, requested_name),
            )
        if self.initial_note == name:
            self.initial_note = renamed.name
        self._adjust_note_settings(name, renamed.name)
        return self._opened(renamed)

    def acquire_note(self, name: str) -> dict[str, bool]:
        self._repository.open_note(name)
        available = (
            True
            if self.coordinator is None
            else self.coordinator.acquire_note(self.session_id, name)
        )
        return {"available": available}

    def open_note_window(self, name: str, focus_editor: bool = False) -> dict[str, str]:
        self._repository.open_note(name)
        if self.coordinator is None:
            raise RuntimeError("Multiple windows are not configured")
        return self.coordinator.open_auxiliary(name, self.session_id, focus_editor=focus_editor)

    def show_main_window(self) -> None:
        if self.coordinator is None:
            raise RuntimeError("Multiple windows are not configured")
        self.coordinator.show_main()

    def request_note_rename(self, name: str) -> dict[str, str]:
        self._repository.open_note(name)
        if self.coordinator is None:
            return {"status": "available"}
        return self.coordinator.request_note_rename(name)

    def open_note(self, name: str) -> dict[str, Any]:
        return self._opened(self._repository.open_note(name))

    def open_agent_instructions(self) -> None:
        name = self._repository.ensure_agent_instructions(agent_setup.instructions())
        self.open_note_window(name)

    def install_agent_skill(self) -> str:
        return agent_setup.install_skill(Path.home())

    def changed_note(self, name: str, revision: str) -> dict[str, Any] | None:
        # Only read the body after a metadata change. Keep retrying until the
        # editor acknowledges the new revision, even if it was busy on arrival.
        try:
            stamp = self._repository.file_stamp(name)
            if self._checked_file == (name, revision, stamp):
                return None
            note = self._repository.open_note(name)
            if stamp != self._repository.file_stamp(name):
                return None
            if note.revision == revision:
                self._checked_file = (name, revision, stamp)
                return None
            return self._opened(note)
        except (OSError, UserVisibleError):
            # A replace can briefly leave a file unavailable. Explicit opens
            # and focus checks still report missing or unreadable files.
            return None

    def save_note(
        self,
        name: str,
        content: str,
        revision: str,
        has_bom: bool,
        newline: str,
        background: str,
        force: bool,
    ) -> dict[str, Any]:
        return self._repository.save_note(
            name,
            content,
            revision,
            has_bom=has_bom,
            newline=newline,
            background=background,
            force=force,
        ).to_dict()

    def recreate_note(
        self,
        name: str,
        content: str,
        has_bom: bool,
        newline: str,
        background: str,
        header: str = "",
    ) -> dict[str, Any]:
        return self._repository.recreate_note(
            name,
            content,
            has_bom=has_bom,
            newline=newline,
            background=background,
            header=header,
        ).to_dict()

    def archive_note(self, name: str) -> dict[str, str]:
        if self.window_role == "note":
            raise UserVisibleError(text("Archive notes from Home.", "请在主页归档便签。"))
        if self.coordinator is None:
            archived_name = self._repository.archive_note(name)
        else:
            archived_name = self.coordinator.run_note_action(
                self.session_id, name, lambda: self._repository.archive_note(name),
            )
        self._adjust_note_settings(name)
        return {"archived_name": archived_name}

    def trash_note(self, name: str) -> None:
        if self.coordinator is None:
            self._repository.trash_note(name, send_file_to_trash)
        else:
            self.coordinator.run_note_action(
                self.session_id, name, lambda: self._repository.trash_note(name, send_file_to_trash),
            )
        self._adjust_note_settings(name)

    def set_note_pinned(self, name: str, pinned: bool) -> dict[str, list[str]]:
        self._repository.open_note(name)
        def update(config):
            others = [n for n in config.pinned_notes if n.casefold() != name.casefold()]
            return {"pinned_notes": [name, *others] if pinned else others}

        return {"pinned_notes": self.config_store.modify(update).pinned_notes}

    def move_pinned_note(self, name: str, direction: int) -> list[str]:
        if direction not in (-1, 1):
            raise ValueError("Invalid direction")

        def update(config):
            pinned = list(config.pinned_notes)
            if name in pinned:
                index = pinned.index(name)
                other = index + direction
                if 0 <= other < len(pinned):
                    pinned[index], pinned[other] = pinned[other], pinned[index]
            return {"pinned_notes": pinned}

        return self.config_store.modify(update).pinned_notes

    def restore_archived_note(self, name: str) -> dict[str, str]:
        return {"restored_name": self._repository.restore_archived_note(name)}

    def delete_archived_note(self, name: str) -> None:
        self._repository.delete_archived_note(name, send_file_to_trash)

    def _ordered_notes(self, *, exclude: str = "", limit: int | None = None) -> list[NoteSummary]:
        return self._repository.list_notes(
            pinned=self.config_store.config.pinned_notes, exclude=exclude, limit=limit,
        )

    def _summaries(self, notes: list[NoteSummary]) -> list[dict[str, Any]]:
        pinned = {name.casefold() for name in self.config_store.config.pinned_notes}
        return [{**note.to_dict(), "pinned": note.name.casefold() in pinned} for note in notes]

    def _adjust_note_settings(self, old: str, new: str | None = None) -> None:
        def update(config):
            positions = dict(config.reading_positions)
            offset = positions.pop(old, None)
            if new and offset:
                positions[new] = offset
            return {
                "pinned_notes": [
                    new if name.casefold() == old.casefold() else name
                    for name in config.pinned_notes if new or name.casefold() != old.casefold()
                ],
                "reading_positions": positions,
            }

        try:
            self.config_store.modify(update)
        except OSError:
            logging.warning("Could not update settings after a note was moved.")

    def choose_directory(self) -> str | None:
        window = self._require_window()
        selected = window.create_file_dialog(
            webview.FileDialog.FOLDER,
            directory=self.config_store.config.save_dir,
            allow_multiple=False,
        )
        return str(selected[0]) if selected else None

    def open_directory(self, path: str) -> None:
        open_directory(Path(path))

    def open_note_in_editor(self, name: str) -> None:
        note = self._repository.open_note(name)
        open_file(self._repository.root / note.name)

    def preview_migration(self, path: str) -> dict[str, Any]:
        if self.coordinator:
            self.coordinator.ensure_storage_can_move()
        return self._storage.preview(Path(path))

    def migrate_directory(self, path: str, preview: dict | None = None) -> dict[str, Any]:
        if not path.strip():
            raise UserVisibleError(
                text("Choose a different storage folder.", "请选择新的保存目录")
            )
        with self._lock:
            def move():
                return self._storage.migrate(Path(path), preview)
            if self.coordinator:
                result = self.coordinator.move_storage(move)
                self._repository = self.coordinator.repository
            else:
                result = move()
                self._repository = NotesRepository(Path(self.config_store.config.save_dir))
            return result.to_dict()

    def set_autostart(self, enabled: bool) -> dict[str, bool]:
        if enabled or self.config_store.config.autostart:
            set_autostart(enabled)
        self.config_store.update(autostart=enabled, ask_autostart=False)
        return {"enabled": enabled}

    def set_always_on_top(self, enabled: bool) -> dict[str, bool]:
        window = self._require_window()
        previous = self._always_on_top
        set_window_topmost(window, enabled)
        try:
            if self.window_role == "main":
                self.config_store.update(always_on_top=enabled)
            self._always_on_top = enabled
        except Exception:
            try:
                set_window_topmost(window, previous)
            except Exception:
                pass
            raise
        return {"enabled": enabled}

    def get_always_on_top(self) -> dict[str, bool]:
        enabled = is_window_topmost(self._require_window())
        if self.window_role == "main" and self.config_store.config.always_on_top != enabled:
            self.config_store.update(always_on_top=enabled)
        self._always_on_top = enabled
        return {"enabled": enabled}

    def set_editor_preferences(
        self, editor_font: str, editor_font_size: int
    ) -> dict[str, Any]:
        validate_editor_preferences(editor_font, editor_font_size)
        updated = self.config_store.update(
            editor_font=editor_font,
            editor_font_size=editor_font_size,
        )
        self._notify_preferences()
        return {
            "editor_font": updated.editor_font,
            "editor_font_size": updated.editor_font_size,
        }

    def set_heading_divider(self, enabled: bool) -> dict[str, bool]:
        self.config_store.update(heading_divider=enabled)
        self._notify_preferences()
        return {"enabled": enabled}

    def set_editor_highlight_color(self, color: str) -> dict[str, str]:
        validate_editor_highlight_color(color)
        normalized = color.upper()
        self.config_store.update(editor_highlight_color=normalized)
        self._notify_preferences()
        return {"color": normalized}

    def set_text_highlight_color(self, color: str) -> dict[str, str]:
        validate_text_highlight_color(color)
        self.config_store.update(text_highlight_color=color)
        self._notify_preferences()
        return {"color": color}

    def start_window_interaction(self, region: str) -> None:
        with self._lock:
            self._window_interaction = start_window_interaction(
                self._require_window(), region
            )

    def update_window_interaction(self) -> None:
        with self._lock:
            interaction = self._window_interaction
        if interaction is not None:
            update_window_interaction(interaction)

    def end_window_interaction(self) -> None:
        with self._lock:
            self._window_interaction = None

    def minimize_window(self) -> None:
        self._require_window().minimize()

    def close_window(self) -> None:
        if self.coordinator is not None:
            self.coordinator.close_session(self.session_id)
            return
        self.allow_close = True
        self._require_window().destroy()

    def cancel_close(self) -> None:
        if self.coordinator is not None:
            self.coordinator.cancel_app_close(self.session_id)

    def _require_window(self) -> webview.Window:
        if self._window is None:
            raise UserVisibleError(text("The window isn't ready yet.", "窗口尚未准备完成。"))
        return self._window


def javascript_api(bridge: DesktopBridge) -> SimpleNamespace:
    """Keep pywebview from recursively reflecting configuration, paths and services."""
    return SimpleNamespace(**{
        name: getattr(bridge, name)
        for name, method in vars(DesktopBridge).items()
        if not name.startswith("_") and name != "attach_window" and callable(method)
    })


class WindowStateSaver:
    """Debounces noisy window events into occasional atomic config writes."""

    def __init__(self, window: webview.Window, config_store: ConfigStore):
        self.window = window
        self.config_store = config_store
        self._timer: threading.Timer | None = None
        self._lock = threading.Lock()

    def schedule(self) -> None:
        with self._lock:
            if self._timer is not None:
                self._timer.cancel()
            self._timer = threading.Timer(0.4, self._save)
            self._timer.daemon = True
            self._timer.start()

    def flush(self) -> None:
        with self._lock:
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None
        self._save()

    def _save(self) -> None:
        try:
            x, y, width, height = window_logical_bounds(self.window)
            self.config_store.update(
                window_x=x,
                window_y=y,
                window_width=width,
                window_height=height,
                window_position_space="logical",
            )
        except Exception:
            # Window state is optional and must never take down the note editor.
            pass


class NoteWindowStateSaver:
    """Persists an open note window's logical position and dimensions."""

    def __init__(
        self,
        window: webview.Window,
        coordinator: WindowCoordinator,
        session_id: str,
    ):
        self.window = window
        self.coordinator = coordinator
        self.session_id = session_id
        self._timer: threading.Timer | None = None
        self._lock = threading.RLock()
        self._stopped = False

    def schedule(self) -> None:
        with self._lock:
            if self._stopped:
                return
            if self._timer is not None:
                self._timer.cancel()
            self._timer = threading.Timer(0.4, self._save)
            self._timer.daemon = True
            self._timer.start()

    def flush(self) -> None:
        with self._lock:
            if self._stopped:
                return
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None
            self._save_locked()

    def stop(self) -> None:
        with self._lock:
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None
            self._stopped = True

    def _save(self) -> None:
        with self._lock:
            if self._stopped:
                return
            self._timer = None
            self._save_locked()

    def _save_locked(self) -> None:
        try:
            x, y, width, height = window_logical_bounds(self.window)
            self.coordinator.save_session_window_state(self.session_id, x, y, width, height)
        except Exception:
            pass
