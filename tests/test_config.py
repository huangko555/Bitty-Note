from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from desktop_notes.bridge import DesktopBridge
from desktop_notes.config import ConfigStore


def test_existing_config_gets_editor_defaults(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text(
        json.dumps({"save_dir": str(tmp_path / "notes")}),
        encoding="utf-8",
    )

    config = ConfigStore(config_path, tmp_path / "fallback").config

    assert config.autostart is True
    assert config.auto_update is True
    assert config.editor_font == "DengXian"
    assert config.editor_font_size == 14
    assert config.heading_divider is True
    assert config.editor_highlight_color == "#456FC4"
    assert config.text_highlight_color == "red"
    assert config.language == "system"
    assert config.window_width == 350
    assert config.window_height == 530
    assert config.open_note_windows == {}
    assert config.pinned_notes == []


def test_open_note_window_bounds_are_validated_when_loading_config(
    tmp_path: Path,
) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text(
        json.dumps({
            "save_dir": str(tmp_path / "notes"),
            "open_note_windows": {
                "Kept.md": {"x": -320, "y": 90, "width": 420, "height": 640},
                "Missing height.md": {"x": 1, "y": 2, "width": 300},
                "Boolean.md": {"x": True, "y": 2, "width": 300, "height": 500},
            },
        }),
        encoding="utf-8",
    )

    config = ConfigStore(config_path, tmp_path / "fallback").config

    assert config.open_note_windows == {
        "Kept.md": {"x": -320, "y": 90, "width": 420, "height": 640}
    }


def test_pinned_notes_are_persisted_ordered_and_cleaned_up(tmp_path: Path) -> None:
    store = ConfigStore(tmp_path / "config.json", tmp_path / "notes")
    bridge = DesktopBridge(store)
    bridge.create_note("第一条")
    bridge.create_note("第二条")

    assert bridge.set_note_pinned("第一条.md", True) == {
        "pinned_notes": ["第一条.md"]
    }
    listed_notes = bridge.list_notes()
    assert [note["name"] for note in listed_notes][0] == "第一条.md"
    assert listed_notes[0]["pinned"] is True
    assert ConfigStore(store.path, tmp_path / "notes").config.pinned_notes == [
        "第一条.md"
    ]

    bridge.set_note_pinned("第二条.md", True)
    os.utime(tmp_path / "notes" / "第一条.md", ns=(2_000_000_000, 2_000_000_000))
    os.utime(tmp_path / "notes" / "第二条.md", ns=(1_000_000_000, 1_000_000_000))
    assert [note["name"] for note in bridge.list_notes()][:2] == [
        "第二条.md",
        "第一条.md",
    ]

    renamed = bridge.rename_note("第一条.md", "置顶记录")
    assert renamed["name"] == "置顶记录.md"
    assert store.config.pinned_notes == ["第二条.md", "置顶记录.md"]

    bridge.archive_note("置顶记录.md")
    assert store.config.pinned_notes == ["第二条.md"]
    restored = bridge.restore_archived_note("置顶记录.md")
    restored_note = next(
        note for note in bridge.list_notes() if note["name"] == restored["restored_name"]
    )
    assert restored_note["pinned"] is False


def test_invalid_editor_preferences_do_not_discard_other_config(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    save_dir = tmp_path / "notes"
    config_path.write_text(
        json.dumps(
            {
                "save_dir": str(save_dir),
                "autostart": True,
                "editor_font": "invalid\nfont",
                "editor_font_size": 99,
            }
        ),
        encoding="utf-8",
    )

    config = ConfigStore(config_path, tmp_path / "fallback").config

    assert config.save_dir == str(save_dir)
    assert config.autostart is True
    assert config.editor_font == "DengXian"
    assert config.editor_font_size == 14


def test_editor_preferences_are_persisted_atomically(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    store = ConfigStore(config_path, tmp_path / "notes")

    store.update(editor_font="霞鹜文楷 GB", editor_font_size=18)
    reloaded = ConfigStore(config_path, tmp_path / "notes").config

    assert reloaded.editor_font == "霞鹜文楷 GB"
    assert reloaded.editor_font_size == 18


def test_heading_divider_preference_is_persisted(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    store = ConfigStore(config_path, tmp_path / "notes")

    store.update(heading_divider=False)
    reloaded = ConfigStore(config_path, tmp_path / "notes").config

    assert reloaded.heading_divider is False


def test_legacy_spellcheck_preference_is_ignored(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text(
        json.dumps({"save_dir": str(tmp_path / "notes"), "spellcheck": True}),
        encoding="utf-8",
    )

    config = ConfigStore(config_path, tmp_path / "fallback").config

    assert "spellcheck" not in config.to_dict()


def test_retired_preferences_do_not_reset_active_settings(tmp_path: Path) -> None:
    path = tmp_path / "config.json"
    path.write_text(json.dumps({
        "last_note": "Old.md", "heading_list_highlight": False,
        "language": "zh-CN", "editor_highlight_color": "#C36B32",
    }), encoding="utf-8")
    store = ConfigStore(path, tmp_path / "notes")
    assert store.config.language == "zh-CN"
    assert store.config.editor_highlight_color == "#C36B32"
    store.update(compact_list=True)
    data = json.loads(path.read_text(encoding="utf-8"))
    assert not {"last_note", "heading_list_highlight"} & data.keys()


def test_editor_highlight_color_is_persisted(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    store = ConfigStore(config_path, tmp_path / "notes")

    store.update(editor_highlight_color="#C36B32")

    assert ConfigStore(config_path, tmp_path / "notes").config.editor_highlight_color == "#C36B32"


def test_invalid_editor_highlight_color_falls_back_without_discarding_config(
    tmp_path: Path,
) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text(
        json.dumps(
            {
                "save_dir": str(tmp_path / "notes"),
                "autostart": False,
                "editor_highlight_color": "blue",
            }
        ),
        encoding="utf-8",
    )

    config = ConfigStore(config_path, tmp_path / "fallback").config

    assert config.autostart is False
    assert config.editor_highlight_color == "#456FC4"


def test_text_highlight_color_is_validated_and_persisted(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    store = ConfigStore(config_path, tmp_path / "notes")

    store.update(text_highlight_color="blue")
    assert ConfigStore(config_path, tmp_path / "notes").config.text_highlight_color == "blue"

    config_path.write_text(
        json.dumps({"save_dir": str(tmp_path / "notes"), "text_highlight_color": "orange"}),
        encoding="utf-8",
    )
    assert ConfigStore(config_path, tmp_path / "notes").config.text_highlight_color == "red"


def test_text_highlight_color_bridge_rejects_unsupported_colors(tmp_path: Path) -> None:
    store = ConfigStore(tmp_path / "config.json", tmp_path / "notes")
    bridge = DesktopBridge(store)

    assert bridge.set_text_highlight_color("blue") == {"color": "blue"}
    assert store.config.text_highlight_color == "blue"
    with pytest.raises(ValueError, match="Unsupported text highlight color"):
        bridge.set_text_highlight_color("orange")


def test_legacy_font_id_is_migrated(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text(
        json.dumps({"save_dir": str(tmp_path / "notes"), "editor_font": "kaiti"}),
        encoding="utf-8",
    )

    config = ConfigStore(config_path, tmp_path / "fallback").config

    assert config.editor_font == "KaiTi"


def test_language_is_persisted(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    store = ConfigStore(config_path, tmp_path / "notes")

    store.update(language="zh-CN")

    assert ConfigStore(config_path, tmp_path / "notes").config.language == "zh-CN"


def test_invalid_language_falls_back_to_system(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text(
        json.dumps({"save_dir": str(tmp_path / "notes"), "language": "invalid"}),
        encoding="utf-8",
    )

    assert ConfigStore(config_path, tmp_path / "fallback").config.language == "system"


def test_invalid_automatic_update_preference_falls_back_to_enabled(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text(
        json.dumps({"save_dir": str(tmp_path / "notes"), "auto_update": "false"}),
        encoding="utf-8",
    )

    assert ConfigStore(config_path, tmp_path / "fallback").config.auto_update is True


@pytest.mark.parametrize("raw", [[], 12, "invalid", {"window_width": "invalid", "save_dir": None}])
def test_malformed_config_uses_safe_field_defaults(tmp_path, raw):
    path = tmp_path / "config.json"
    path.write_text(json.dumps(raw), encoding="utf-8")
    config = ConfigStore(path, tmp_path / "notes").config
    assert config.save_dir == str(tmp_path / "notes")
    assert config.window_width == 350


def test_unchanged_config_updates_do_not_rewrite_the_file(tmp_path, monkeypatch):
    store = ConfigStore(tmp_path / "config.json", tmp_path / "notes")
    writes = []
    write = store._write
    def record(value):
        writes.append(value)
        write(value)
    monkeypatch.setattr(store, "_write", record)
    store.update(compact_list=True)
    store.update(compact_list=True)
    store.update(compact_list=True)
    assert len(writes) == 1


def test_invalid_optional_config_fields_keep_the_valid_save_directory(tmp_path):
    directory = str(tmp_path / "existing")
    path = tmp_path / "config.json"
    path.write_text(json.dumps({"save_dir": directory, "language": [], "window_width": True, "autostart": "false", "last_update_check_ms": "invalid"}), encoding="utf-8")
    config = ConfigStore(path, tmp_path / "fallback").config
    assert config.save_dir == directory
    assert config.language == "system"
    assert config.window_width == 350
    assert config.autostart is True
    assert config.last_update_check_ms is None
