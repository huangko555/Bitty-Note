from __future__ import annotations

import json
import os
from pathlib import Path
from types import SimpleNamespace

import pytest

from desktop_notes.bridge import DesktopBridge
from desktop_notes.config import ConfigStore
from desktop_notes.errors import UserVisibleError
from desktop_notes.repository import NotesRepository
from desktop_notes.storage import StorageManager
from desktop_notes.window_coordinator import WindowCoordinator, WindowSession


def test_quick_open_reads_only_the_five_visible_notes_in_home_order(tmp_path, monkeypatch):
    folder = tmp_path / "notes"
    store = ConfigStore(tmp_path / "config.json", folder)
    bridge = DesktopBridge(store)
    store.update(pinned_notes=["Missing.md", "a.md", "C.md", "B.md"])
    for index, letter in enumerate("ABCDEFGHIJ"):
        path = folder / f"{letter}.md"
        path.write_text(f"---\nbitty-background: mint\n---\n{letter}", encoding="utf-8")
        modified = (1_700_000_000 + min(index, 8)) * 1_000_000_000
        os.utime(path, ns=(modified, modified))
    reads = []
    read_bytes = Path.read_bytes

    def record_read(path):
        if path.parent == folder:
            reads.append(path.name)
        return read_bytes(path)

    monkeypatch.setattr(Path, "read_bytes", record_read)
    quick = bridge.list_quick_notes("c.MD")
    assert [row["name"] for row in quick] == ["A.md", "B.md", "I.md", "J.md", "H.md"]
    assert [row["pinned"] for row in quick] == [True, True, False, False, False]
    assert all(row["background"] == "mint" for row in quick)
    assert sorted(reads) == ["A.md", "B.md", "H.md", "I.md", "J.md"]
    assert quick == [row for row in bridge.list_notes() if row["name"] != "C.md"][:5]


def test_metadata_is_byte_stable_and_only_the_top_level_color_changes(tmp_path):
    raw = "---\r\ncustom:\r\n  bitty-background: sky\r\nbitty-background: 'mint'  # note\r\n---\r\n \r\n"
    path = tmp_path / "Weekly.md"
    path.write_bytes((raw + "old").encode("utf-8-sig"))
    repo = NotesRepository(tmp_path)
    before = repo.open_note(path.name)
    assert before.background == "mint"
    saved = repo.save_note(path.name, "new", before.revision, has_bom=True,
                           newline="\r\n", background="mint")
    assert path.read_bytes() == (raw + "new").encode("utf-8-sig")
    saved = repo.save_note(path.name, "new", saved.revision, has_bom=True,
                           newline="\r\n", background="peach")
    assert path.read_bytes() == (raw.replace("'mint'", "'peach'") + "new").encode("utf-8-sig")
    saved = repo.save_note(path.name, "new", saved.revision, has_bom=True,
                           newline="\r\n", background="default")
    assert path.read_bytes() == (raw.replace("'mint'", "'default'") + "new").encode("utf-8-sig")
    assert repo.open_note(path.name).background == "default"
    repo.save_note(path.name, "new", saved.revision, has_bom=True,
                   newline="\r\n", background="mint")
    assert path.read_bytes() == (raw + "new").encode("utf-8-sig")


def test_invalid_utf8_is_not_moved_or_duplicated(tmp_path):
    path = tmp_path / "Unknown.md"
    path.write_bytes(b"\xa1")
    repo = NotesRepository(tmp_path)
    for action in (repo.rename_note, repo.duplicate_note):
        with pytest.raises(UserVisibleError):
            action(path.name, "Other")
    assert list(tmp_path.iterdir()) == [path]


def test_preview_hides_multiline_comments_and_keeps_identifiers(tmp_path):
    path = tmp_path / "Preview.md"
    path.write_text("<!-- private\ntext -->\n1. [x] snake_case __bold__\n<!-- hidden -->visible")
    assert NotesRepository(tmp_path).list_notes()[0].preview == "snake_case bold visible"


def test_preview_only_hides_complete_unescaped_comments(tmp_path):
    path = tmp_path / "Preview.md"
    path.write_text(
        r"\<!-- shown --> visible <!-- hidden -->" "\n"
        r"\\<!-- also hidden --> text" "\n"
        "<!-- unfinished",
        encoding="utf-8",
    )
    assert NotesRepository(tmp_path).list_notes()[0].preview == r"<!-- shown --> visible \ text <!-- unfinished"


def test_overwrite_confirms_only_the_revision_shown(tmp_path):
    path = tmp_path / "notes" / "A.md"
    repo = NotesRepository(path.parent)
    path.write_bytes(b"first")
    opened = repo.open_note(path.name)
    path.write_bytes(b"second")
    params = {"has_bom": False, "newline": "\n", "force": True}
    result = repo.save_note(path.name, "draft", opened.revision, **params)
    assert result.status == "conflict"
    assert path.read_bytes() == b"second"
    repo.save_note(path.name, "draft", result.revision, **params)
    assert path.read_bytes() == b"draft"


def test_change_during_save_is_detected_before_replace(tmp_path, monkeypatch):
    repo = NotesRepository(tmp_path)
    note = repo.create_note("A")
    path = tmp_path / note.name
    atomic = repo._atomic_write

    def edit_after_first_check(target, data, expected):
        target.write_bytes(b"concurrent edit")
        return atomic(target, data, expected)

    monkeypatch.setattr(repo, "_atomic_write", edit_after_first_check)
    result = repo.save_note(note.name, "draft", note.revision, has_bom=False, newline="\n")
    assert result.status == "conflict"
    assert path.read_bytes() == b"concurrent edit"
    assert not list(tmp_path.glob("*.tmp"))


def _locked_file():
    error = PermissionError("locked")
    error.winerror = 5
    return error


@pytest.mark.parametrize("persistent", [False, True])
def test_config_retries_short_locks_but_never_claims_a_failed_save(tmp_path, monkeypatch, persistent):
    store = ConfigStore(tmp_path / "config.json", tmp_path / "notes")
    store.update(language="en")
    original = os.replace
    attempts = 0

    def replace(staged, target):
        nonlocal attempts
        if target == store.path:
            attempts += 1
            if persistent or attempts == 1:
                raise _locked_file()
        return original(staged, target)

    monkeypatch.setattr(os, "replace", replace)
    if persistent:
        with pytest.raises(PermissionError):
            store.update(language="zh-CN")
        assert 1 < attempts <= 5
    else:
        store.update(language="zh-CN")
        assert attempts == 2
    expected = "en" if persistent else "zh-CN"
    assert store.config.language == expected
    for path in (store.path, store.backup_path):
        assert json.loads(path.read_bytes())["language"] == expected
    assert not list(tmp_path.glob("*.tmp"))


@pytest.mark.parametrize("external", ["unchanged", "edited", "deleted"])
def test_save_rechecks_the_file_after_a_windows_lock(tmp_path, monkeypatch, external):
    path = tmp_path / "Test.md"
    path.write_bytes(b"before")
    repo = NotesRepository(tmp_path)
    note = repo.open_note(path.name)
    original = os.replace
    attempts = 0

    def replace(staged, target):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            if external == "edited":
                path.write_bytes(b"external")
            elif external == "deleted":
                path.unlink()
            raise _locked_file()
        return original(staged, target)

    monkeypatch.setattr(os, "replace", replace)
    result = repo.save_note(path.name, "mine", note.revision, has_bom=False, newline="\n")
    if external == "unchanged":
        assert result.status == "saved" and path.read_bytes() == b"mine"
    elif external == "edited":
        assert result.status == "conflict" and path.read_bytes() == b"external"
    else:
        assert result.status == "missing" and not path.exists()
    assert not list(tmp_path.glob("*.tmp"))


@pytest.mark.parametrize("has_previous_file", [False, True])
def test_note_operations_neither_create_nor_touch_old_history(tmp_path, has_previous_file):
    path = tmp_path / "history.sqlite3"
    if has_previous_file:
        path.write_bytes(b"old local data")
    config = tmp_path / "config.json"
    config.write_text(json.dumps({"save_dir": str(tmp_path / "notes"), "history_enabled": True}))
    store = ConfigStore(config, tmp_path / "notes")
    bridge = DesktopBridge(store, WindowCoordinator(store))
    note = bridge.create_note("Draft")
    bridge.save_note(note["name"], "first", note["revision"], False, "\n", "sky", False)
    updated = bridge.open_note(note["name"])
    bridge.save_note(note["name"], "changed", updated["revision"], False, "\n", "sky", False)
    bridge.rename_note(note["name"], "Revised")
    bridge.archive_note("Revised.md")
    bridge.restore_archived_note("Revised.md")
    assert bridge.open_note("Revised.md")["content"] == "changed"
    assert "history_enabled" not in store.config.to_dict()
    assert not any("history" in key for key in dir(bridge))
    assert not path.exists() if not has_previous_file else path.read_bytes() == b"old local data"


def test_configuration_bom_backup_and_recovery_preserve_the_bad_file(tmp_path):
    path = tmp_path / "config.json"
    path.write_text(json.dumps({"save_dir": str(tmp_path / "custom"), "auto_update": False}),
                    encoding="utf-8-sig")
    store = ConfigStore(path, tmp_path / "default")
    assert not store.config.auto_update
    store.update(theme="dark")
    path.write_bytes(b"not JSON")
    restored = ConfigStore(path, tmp_path / "default")
    assert restored.recovered
    assert restored.config.theme == "dark"
    assert restored.config.save_dir == str(tmp_path / "custom")
    restored.update(compact_list=True)
    assert next(tmp_path.glob("*.invalid-*.json")).read_bytes() == b"not JSON"
    assert not ConfigStore(path, tmp_path).recovered


def test_fresh_install_uses_language_and_requires_autostart_opt_in(tmp_path, monkeypatch):
    monkeypatch.setattr("desktop_notes.config.system_language", lambda: "zh-CN")
    config = ConfigStore(tmp_path / "config.json", tmp_path / "notes").config
    assert config.language == "system" and config.effective_language == "zh-CN"
    assert not config.autostart and config.ask_autostart


def test_migration_preview_and_rename_follow_note_identity(tmp_path):
    source, target = tmp_path / "A", tmp_path / "B"
    source.mkdir()
    target.mkdir()
    (source / "A.md").write_bytes(b"source")
    (target / "A.md").write_bytes(b"keep")
    (source / "Archive" / "other").mkdir(parents=True)
    unrelated = [source / "Archive" / "old.txt", source / "Archive" / "other" / "old.md"]
    for path in unrelated:
        path.write_bytes(b"not managed")
    store = ConfigStore(tmp_path / "config.json", source)
    store.update(pinned_notes=["A.md"], reading_positions={"A.md": 123})
    move = StorageManager(store, lambda p: p.unlink())
    preview = move.preview(target)
    assert preview["note_count"] == 1 and preview["archive_count"] == 0
    assert preview["renamed_files"] == [["A.md", "A (2).md"]]
    result = move.migrate(target, preview)
    assert result.renamed_files == (("A.md", "A (2).md"),)
    assert store.config.pinned_notes == ["A (2).md"]
    assert store.config.reading_positions == {"A (2).md": 123}
    assert all(path.exists() for path in unrelated)


@pytest.mark.parametrize("with_note", [True, False])
def test_migration_preview_is_bound_to_the_confirmed_folder(tmp_path, with_note):
    source, approved, other = tmp_path / "A", tmp_path / "B", tmp_path / "C"
    source.mkdir()
    if with_note:
        (source / "note.md").write_bytes(b"original")
    store = ConfigStore(tmp_path / "config.json", source)
    manager = StorageManager(store, lambda path: pytest.fail("Unexpected recycling"))
    preview = manager.preview(approved)
    with pytest.raises(UserVisibleError):
        manager.migrate(other, preview)
    assert store.config.save_dir == str(source)
    assert not approved.exists() and not other.exists()
    if with_note:
        assert (source / "note.md").read_bytes() == b"original"


@pytest.mark.parametrize("alter", ["target", "source", "new", "rollback", "locked"])
def test_migration_detects_edits_and_preserves_changed_destinations(tmp_path, monkeypatch, alter):
    source, target = tmp_path / "old", tmp_path / "new"
    source.mkdir()
    for name in ("A.md", "B.md"):
        (source / name).write_bytes(b"original")
    store = ConfigStore(tmp_path / "config.json", source)
    manager = StorageManager(store, lambda path: path.unlink())
    commit = manager._commit_copy

    def change(staged, final):
        if final.name == "B.md" and alter in {"rollback", "locked"}:
            if alter == "rollback":
                (target / "A.md").write_bytes(b"edited")
            raise OSError("busy")
        commit(staged, final)
        if final.name == "A.md" and alter not in {"rollback", "locked"}:
            path = {"target": target / "A.md", "source": source / "A.md", "new": source / "C.md"}[alter]
            path.write_bytes(b"edited")

    monkeypatch.setattr(manager, "_commit_copy", change)
    if alter == "locked":
        unlink = Path.unlink

        def prevent_rollback(path, **kwargs):
            if path == target / "A.md":
                raise PermissionError("locked")
            return unlink(path, **kwargs)

        monkeypatch.setattr(Path, "unlink", prevent_rollback)
    with pytest.raises(UserVisibleError) as caught:
        manager.migrate(target)
    assert store.config.save_dir == str(source)
    assert (source / "A.md").exists() and (source / "B.md").exists()
    if alter in {"target", "rollback"}:
        assert (target / "A.md").read_bytes() == b"edited"
    if alter == "locked":
        assert (target / "A.md").read_bytes() == b"original"
    if alter in {"target", "rollback", "locked"}:
        assert str(target / "A.md") in str(caught.value)
    else:
        assert not (target / "A.md").exists()


def test_archive_collision_after_name_selection_cannot_replace_data(tmp_path, monkeypatch):
    repo = NotesRepository(tmp_path)
    note = repo.create_note("A")
    unique = repo._unique_path

    def choose(directory, name):
        target = unique(directory, name)
        target.write_bytes(b"concurrent")
        return target

    monkeypatch.setattr(repo, "_unique_path", choose)
    with pytest.raises(UserVisibleError):
        repo.archive_note(note.name)
    assert (tmp_path / note.name).exists()
    assert (tmp_path / "Archive" / note.name).read_bytes() == b"concurrent"


def test_save_as_moves_the_window_not_the_original_and_focuses_existing_owner(tmp_path, monkeypatch):
    store = ConfigStore(tmp_path / "config.json", tmp_path / "notes")
    coordinator = WindowCoordinator(store)
    repo = coordinator.repository
    data = "---\r\nbitty-background: rose\r\n---\r\n\r\n1. [x] done\r\n".encode("utf-8-sig")
    first = repo.create_copy("Last week", data)
    titles, focused = [], []
    monkeypatch.setattr("desktop_notes.window_coordinator.focus_window", focused.append)
    window = SimpleNamespace(set_title=titles.append)
    bridge = DesktopBridge(store, coordinator, session_id="note", window_role="note",
                           initial_note=first.name)
    coordinator.register(WindowSession("note", "note", window, bridge, first.name))
    coordinator.save_window_state(first.name, -10, 58, 399, 641)
    bridge.set_reading_position(first.name, 52)
    copied = bridge.save_as_note(first.name, "This week", first.revision)
    assert copied["reading_position"] == 0 and copied["background"] == "rose"
    assert (repo.root / first.name).read_bytes() == (repo.root / copied["name"]).read_bytes() == data
    assert titles[-1] == "This week"
    assert store.config.open_note_windows == {
        "This week.md": {"x": -10, "y": 58, "width": 399, "height": 641}
    }
    assert store.config.note_window_sizes[first.name] == {"width": 399, "height": 641}
    assert bridge.switch_note(copied["name"], first.name)["reading_position"] == 52
    other = SimpleNamespace(set_title=lambda title: None)
    coordinator.register(WindowSession("other", "note", other, SimpleNamespace(), copied["name"]))
    assert bridge.switch_note(first.name, copied["name"]) is None
    assert focused == [other] and bridge.initial_note == first.name
    with pytest.raises(UserVisibleError):
        bridge.archive_note(first.name)
    assert coordinator.note_name("note") == first.name
    assert (repo.root / first.name).read_bytes() == data


def test_open_draft_reserves_its_missing_name_until_recreated(tmp_path):
    store = ConfigStore(tmp_path / "config.json", tmp_path / "notes")
    coordinator = WindowCoordinator(store)
    repo = coordinator.repository
    original = repo.create_copy("Missing", b"before")
    repo.save_note(original.name, "version 2", original.revision, has_bom=False, newline="\n")
    coordinator.register(WindowSession("waiting", "note", SimpleNamespace(), SimpleNamespace(), original.name))
    (repo.root / original.name).unlink()
    existing = repo.create_note("missing")
    assert existing.name == "missing (2).md"
    with pytest.raises(UserVisibleError):
        repo.rename_note(existing.name, "Missing")
    recreated = repo.recreate_note("Missing.md", "recovered", has_bom=False, newline="\n")
    assert recreated.content == "recovered"
    assert (repo.root / original.name).read_bytes() == b"recovered"


def test_new_file_race_cannot_overwrite_another_editors_note(tmp_path, monkeypatch):
    import desktop_notes.repository as repository

    move = repository._move_exclusive

    def race(source, target):
        assert source.read_bytes() == b"draft"
        target.write_bytes(b"created in another editor")
        move(source, target)

    monkeypatch.setattr(repository, "_move_exclusive", race)
    with pytest.raises(UserVisibleError):
        NotesRepository(tmp_path).create_copy("New", b"draft")
    assert (tmp_path / "New.md").read_bytes() == b"created in another editor"
    assert not list(tmp_path.glob("*.tmp"))


def test_windows_device_name_is_escaped_before_the_first_extension(tmp_path):
    assert NotesRepository(tmp_path).create_note("CON.extra").name == "CON-.extra.md"


def test_test_instance_suffix_requires_a_matching_isolated_profile(tmp_path, monkeypatch):
    from desktop_notes.main import _instance_suffix

    instance_id = "ab" * 16
    monkeypatch.setenv("BITTY_TEST_INSTANCE", instance_id)
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "regular" / instance_id))
    assert _instance_suffix() == ""
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "native-e2e" / instance_id))
    assert _instance_suffix() == f".Test.{instance_id}"
    monkeypatch.setenv("BITTY_TEST_INSTANCE", "a/b")
    assert _instance_suffix() == ""


def test_same_number_of_notes_but_changed_names_requires_another_preview(tmp_path):
    source, target = tmp_path / "old", tmp_path / "new"
    source.mkdir()
    (source / "A.md").write_bytes(b"note")
    manager = StorageManager(ConfigStore(tmp_path / "config.json", source), lambda path: path.unlink())
    preview = manager.preview(target)
    (source / "A.md").rename(source / "B.md")
    with pytest.raises(UserVisibleError):
        manager.migrate(target, preview)
    assert (source / "B.md").is_file()
    assert not (target / "B.md").exists()


def test_new_file_during_final_switch_is_retained_and_reported(tmp_path):
    source, target = tmp_path / "old", tmp_path / "new"
    source.mkdir()
    (source / "A.md").write_bytes(b"original")
    later = source / "Added after verification.md"

    def recycle(path):
        later.write_bytes(b"new")
        path.unlink()

    result = StorageManager(ConfigStore(tmp_path / "config.json", source), recycle).migrate(target)
    assert result.retained_files == (str(later),)
    assert later.read_bytes() == b"new"
    assert (target / "A.md").read_bytes() == b"original"
