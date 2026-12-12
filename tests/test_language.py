from __future__ import annotations

from pathlib import Path

from desktop_notes.bridge import DesktopBridge
from desktop_notes.config import ConfigStore


class WindowStub:
    def __init__(self) -> None:
        self.title = ""

    def set_title(self, title: str) -> None:
        self.title = title


def test_language_change_updates_taskbar_window_title(tmp_path: Path) -> None:
    store = ConfigStore(tmp_path / "config.json", tmp_path / "notes")
    bridge = DesktopBridge(store)
    window = WindowStub()
    bridge.attach_window(window)  # type: ignore[arg-type]

    assert bridge.set_language("zh-CN") == {"language": "zh-CN"}
    assert window.title == "小记"
    assert bridge.set_language("en") == {"language": "en"}
    assert window.title == "Bitty"



def test_system_choice_tracks_the_os_and_preserves_manual_overrides(tmp_path, monkeypatch):
    import json

    preference = tmp_path / "config.json"
    store = ConfigStore(preference, tmp_path / "notes")
    monkeypatch.setattr("desktop_notes.config.system_language", lambda: "zh-CN")
    bridge = DesktopBridge(store)
    window = WindowStub()
    bridge.attach_window(window)
    assert store.config.language == "system"
    assert store.config.effective_language == "zh-CN"
    assert bridge.set_language("en") == {"language": "en"}
    assert ConfigStore(preference, tmp_path).config.effective_language == "en"
    assert bridge.set_language("system") == {"language": "zh-CN"}
    assert json.loads(preference.read_text(encoding="utf-8"))["language"] == "system"
    assert window.title == "小记"
    monkeypatch.setattr("desktop_notes.config.system_language", lambda: "en")
    assert ConfigStore(preference, tmp_path).config.effective_language == "en"
    assert bridge.set_language("system") == {"language": "en"}
    assert window.title == "Bitty"


def test_windows_language_uses_all_chinese_variants_and_english_elsewhere(monkeypatch):
    import ctypes
    import sys

    if sys.platform != "win32":
        import pytest
        pytest.skip("Windows UI language IDs")

    from desktop_notes.config import system_language
    for lang_id, expected in [
        (0x0804, "zh-CN"), (0x0404, "zh-CN"), (0x0C04, "zh-CN"),
        (0x0409, "en"), (0x0411, "en"), (0x040C, "en"),
    ]:
        monkeypatch.setattr(ctypes.windll.kernel32, "GetUserDefaultUILanguage", lambda: lang_id)
        assert system_language() == expected
