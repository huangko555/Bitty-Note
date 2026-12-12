from __future__ import annotations

import json
import locale
import logging
import time
import os
import re
import tempfile
import threading
from dataclasses import asdict, dataclass, field, fields, replace
from pathlib import Path
from typing import Any, Callable

from .file_io import replace_staged_file
from .i18n import SUPPORTED_LANGUAGES


LANGUAGE_PREFERENCES = SUPPORTED_LANGUAGES | {"system"}


def system_language() -> str:
    try:
        if os.name == "nt":
            import ctypes

            lang_id = ctypes.windll.kernel32.GetUserDefaultUILanguage()
            return "zh-CN" if lang_id & 0x3ff == 4 else "en"
        return "zh-CN" if (locale.getlocale()[0] or "").lower().startswith("zh") else "en"
    except (AttributeError, OSError, ValueError):
        return "en"


DEFAULT_EDITOR_FONT = "DengXian"
DEFAULT_EDITOR_FONT_SIZE = 14
DEFAULT_EDITOR_HIGHLIGHT_COLOR = "#456FC4"
# This is the user's initial toolbar preference. It is intentionally separate
# from the Markdown fallback color, which remains green for legacy `==text==`.
DEFAULT_TEXT_HIGHLIGHT_COLOR = "red"
TEXT_HIGHLIGHT_COLORS = {"red", "yellow", "blue", "green"}
MIN_EDITOR_FONT_SIZE = 12
MAX_EDITOR_FONT_SIZE = 22
LEGACY_EDITOR_FONTS = {
    "microsoft_yahei": "Microsoft YaHei",
    "dengxian": "DengXian",
    "simsun": "SimSun",
    "kaiti": "KaiTi",
    "system": "Microsoft YaHei",
}


def validate_editor_preferences(editor_font: str, editor_font_size: int) -> None:
    if (
        not isinstance(editor_font, str)
        or not editor_font.strip()
        or len(editor_font) > 100
        or any(ord(character) < 32 for character in editor_font)
    ):
        raise ValueError("Unsupported editor font")
    if (
        isinstance(editor_font_size, bool)
        or not isinstance(editor_font_size, int)
        or not MIN_EDITOR_FONT_SIZE <= editor_font_size <= MAX_EDITOR_FONT_SIZE
    ):
        raise ValueError("Editor font size is out of range")


def validate_editor_highlight_color(color: str) -> None:
    if not isinstance(color, str) or re.fullmatch(r"#[0-9a-fA-F]{6}", color) is None:
        raise ValueError("Unsupported editor highlight color")


def validate_text_highlight_color(color: str) -> None:
    if not isinstance(color, str) or color not in TEXT_HIGHLIGHT_COLORS:
        raise ValueError("Unsupported text highlight color")


@dataclass(frozen=True)
class AppConfig:
    save_dir: str
    language: str = "system"
    autostart: bool = True
    ask_autostart: bool = False
    always_on_top: bool = False
    window_x: int | None = None
    window_y: int | None = None
    window_width: int = 350
    window_height: int = 530
    window_position_space: str | None = None
    note_window_sizes: dict[str, dict[str, int]] = field(default_factory=dict)
    open_note_windows: dict[str, dict[str, int]] = field(default_factory=dict)
    pinned_notes: list[str] = field(default_factory=list)
    reading_positions: dict[str, int] = field(default_factory=dict)
    theme: str = "system"
    compact_list: bool = False
    editor_font: str = DEFAULT_EDITOR_FONT
    editor_font_size: int = DEFAULT_EDITOR_FONT_SIZE
    heading_divider: bool = True
    editor_highlight_color: str = DEFAULT_EDITOR_HIGHLIGHT_COLOR
    text_highlight_color: str = DEFAULT_TEXT_HIGHLIGHT_COLOR
    auto_update: bool = True
    last_update_check_ms: int | None = None
    last_update_attempt_ms: int | None = None
    available_version: str | None = None
    downloaded_update_version: str | None = None
    pending_update_version: str | None = None
    automatic_update_error_version: str | None = None

    @property
    def effective_language(self) -> str:
        return system_language() if self.language == "system" else self.language

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class ConfigStore:
    """Persists the complete application configuration as one atomic JSON file."""

    def __init__(self, path: Path, default_save_dir: Path):
        self.path = path
        self.default_save_dir = default_save_dir
        self._lock = threading.RLock()
        self.recovered = False
        self.backup_path = path.with_suffix(path.suffix + ".bak")
        self._config = self._load()

    @property
    def config(self) -> AppConfig:
        with self._lock:
            return self._config

    def modify(self, changes: Callable[[AppConfig], dict[str, Any]]) -> AppConfig:
        """Keep a read-modify-write of shared per-note settings atomic across windows."""
        with self._lock:
            return self.update(**changes(self._config))

    def update(self, **changes: Any) -> AppConfig:
        allowed = {item.name for item in fields(AppConfig)}
        unknown = changes.keys() - allowed
        if unknown:
            raise ValueError(f"Unknown configuration fields: {sorted(unknown)}")
        with self._lock:
            updated = replace(self._config, **changes)
            if updated == self._config and self.path.is_file() and not self.recovered:
                return self._config
            self._write(updated)
            self._config = updated
            return updated

    def _load(self) -> AppConfig:
        for path in (self.path, self.backup_path):
            if not path.exists():
                continue
            try:
                raw = json.loads(path.read_text(encoding="utf-8-sig"))
                if not isinstance(raw, dict):
                    raise ValueError("Configuration must be an object")
                if path == self.backup_path:
                    self.recovered = True
                return self._decode(raw)
            except (OSError, ValueError, TypeError):
                self.recovered = True
                logging.warning("Unable to load %s", path.name)
        return AppConfig(
            save_dir=str(self.default_save_dir), autostart=False,
            ask_autostart=not self.recovered, auto_update=not self.recovered,
        )

    def _decode(self, raw: dict[str, Any]) -> AppConfig:
        allowed = {item.name for item in fields(AppConfig)}
        values = {key: value for key, value in raw.items() if key in allowed}
        defaults = AppConfig(save_dir=str(self.default_save_dir))
        if not isinstance(values.get("save_dir"), str) or not values["save_dir"].strip():
            values["save_dir"] = defaults.save_dir
        for name in ("autostart", "ask_autostart", "always_on_top", "auto_update", "heading_divider", "compact_list"):
            if name in values and not isinstance(values[name], bool):
                values[name] = getattr(defaults, name)
        for name in ("window_width", "window_height"):
            value = values.get(name)
            if name in values and (not isinstance(value, int) or isinstance(value, bool) or value <= 0):
                values[name] = getattr(defaults, name)
        for name in ("window_x", "window_y", "last_update_check_ms", "last_update_attempt_ms"):
            value = values.get(name)
            if value is not None and (not isinstance(value, int) or isinstance(value, bool)):
                values[name] = None
        for name in ("available_version", "downloaded_update_version", "pending_update_version", "automatic_update_error_version"):
            if values.get(name) is not None and not isinstance(values[name], str):
                values[name] = None
        language = values.get("language")
        if not isinstance(language, str) or language not in LANGUAGE_PREFERENCES:
            values["language"] = defaults.language
        if values.get("window_position_space") not in (None, "logical"):
            values["window_position_space"] = None
        editor_font = values.get("editor_font", DEFAULT_EDITOR_FONT)
        if isinstance(editor_font, str):
            values["editor_font"] = LEGACY_EDITOR_FONTS.get(
                editor_font, editor_font
            )
        try:
            validate_editor_preferences(
                values.get("editor_font", DEFAULT_EDITOR_FONT),
                values.get("editor_font_size", DEFAULT_EDITOR_FONT_SIZE),
            )
        except ValueError:
            values["editor_font"] = DEFAULT_EDITOR_FONT
            values["editor_font_size"] = DEFAULT_EDITOR_FONT_SIZE
        try:
            validate_editor_highlight_color(
                values.get("editor_highlight_color", DEFAULT_EDITOR_HIGHLIGHT_COLOR)
            )
        except ValueError:
            values["editor_highlight_color"] = DEFAULT_EDITOR_HIGHLIGHT_COLOR
        try:
            validate_text_highlight_color(
                values.get("text_highlight_color", DEFAULT_TEXT_HIGHLIGHT_COLOR)
            )
        except ValueError:
            values["text_highlight_color"] = DEFAULT_TEXT_HIGHLIGHT_COLOR
        if values.get("theme") not in ("light", "dark", "system"):
            values["theme"] = "system"
        positions = values.get("reading_positions")
        values["reading_positions"] = {
            key: value for key, value in positions.items()
            if isinstance(key, str) and type(value) is int and 0 < value < 2**31
        } if isinstance(positions, dict) else {}
        raw_sizes = values.get("note_window_sizes", {})
        if isinstance(raw_sizes, dict):
            values["note_window_sizes"] = {
                name: {"width": size["width"], "height": size["height"]}
                for name, size in raw_sizes.items()
                if isinstance(name, str)
                and isinstance(size, dict)
                and isinstance(size.get("width"), int)
                and not isinstance(size.get("width"), bool)
                and isinstance(size.get("height"), int)
                and not isinstance(size.get("height"), bool)
                and size["width"] > 0
                and size["height"] > 0
            }
        else:
            values["note_window_sizes"] = {}
        raw_open_windows = values.get("open_note_windows", {})
        if isinstance(raw_open_windows, dict):
            values["open_note_windows"] = {
                name: {
                    "x": bounds["x"],
                    "y": bounds["y"],
                    "width": bounds["width"],
                    "height": bounds["height"],
                }
                for name, bounds in raw_open_windows.items()
                if isinstance(name, str)
                and name.strip()
                and isinstance(bounds, dict)
                and all(
                    isinstance(bounds.get(key), int)
                    and not isinstance(bounds.get(key), bool)
                    for key in ("x", "y", "width", "height")
                )
                and bounds["width"] > 0
                and bounds["height"] > 0
            }
        else:
            values["open_note_windows"] = {}
        raw_pinned_notes = values.get("pinned_notes", [])
        if isinstance(raw_pinned_notes, list):
            values["pinned_notes"] = [
                name
                for name in raw_pinned_notes
                if isinstance(name, str) and name.strip()
            ]
        else:
            values["pinned_notes"] = []
        return AppConfig(**values)

    def _write(self, config: AppConfig) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        if self.recovered and self.path.exists():
            # Preserve the original bytes for manual recovery before replacing the file.
            damaged = self.path.with_suffix(f".invalid-{time.time_ns()}.json")
            with damaged.open("xb") as stream:
                stream.write(self.path.read_bytes())
        self._write_json(self.path, config)
        self.recovered = False
        try:
            self._write_json(self.backup_path, config)
        except OSError:
            logging.warning("Unable to refresh configuration backup.")

    @staticmethod
    def _write_json(path: Path, config: AppConfig) -> None:
        descriptor, raw_temp_path = tempfile.mkstemp(
            prefix=f".{path.name}.", suffix=".tmp", dir=path.parent
        )
        temp_path = Path(raw_temp_path)
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as stream:
                json.dump(config.to_dict(), stream, ensure_ascii=False, indent=2)
                stream.write("\n")
                stream.flush()
                os.fsync(stream.fileno())
            replace_staged_file(temp_path, path)
        finally:
            temp_path.unlink(missing_ok=True)
