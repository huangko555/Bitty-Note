from pathlib import Path

import pytest

from desktop_notes.errors import UserVisibleError
from desktop_notes.repository import NotesRepository


def test_create_sanitizes_and_deduplicates_names(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)

    first = repository.create_note('  CON<>:"/\\|?*  ')
    second = repository.create_note(first.name.upper())

    assert first.name == "CON---------.md"
    assert second.name == "CON--------- (2).md"
    assert {note.name for note in repository.list_notes()} == {first.name, second.name}


def test_duplicate_preserves_bytes_and_deduplicates_name(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    source = repository.create_note("记录")
    source_path = tmp_path / source.name
    source_bytes = b"\xef\xbb\xbffirst\r\nsecond\r\n"
    source_path.write_bytes(source_bytes)

    first = repository.duplicate_note(source.name, "记录 副本")
    second = repository.duplicate_note(source.name, "记录 副本")

    assert first.name == "记录 副本.md"
    assert second.name == "记录 副本 (2).md"
    assert (tmp_path / first.name).read_bytes() == source_bytes
    assert first.content == "first\nsecond\n"
    assert first.has_bom is True
    assert first.newline == "\r\n"


def test_rename_preserves_bytes_and_sanitizes_name(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    source = repository.create_note("记录")
    source_bytes = b"\xef\xbb\xbffirst\r\nsecond\r\n"
    (tmp_path / source.name).write_bytes(source_bytes)

    renamed = repository.rename_note(source.name, "  新:名称.md  ")

    assert renamed.name == "新-名称.md"
    assert not (tmp_path / source.name).exists()
    assert (tmp_path / renamed.name).read_bytes() == source_bytes
    assert renamed.content == "first\nsecond\n"
    assert renamed.has_bom is True
    assert renamed.newline == "\r\n"


def test_rename_refuses_to_overwrite_an_existing_note(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    source = repository.create_note("甲")
    existing = repository.create_note("乙")

    with pytest.raises(UserVisibleError):
        repository.rename_note(source.name, existing.name.upper())

    assert (tmp_path / source.name).exists()
    assert (tmp_path / existing.name).exists()


def test_note_previews_hide_empty_line_markers(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    note = repository.create_note("记录")
    (tmp_path / note.name).write_text(
        "<!-- bitty-empty-line -->\n# 标题\n- <!-- bitty-empty-line -->\n正文",
        encoding="utf-8",
    )

    assert repository.list_notes()[0].preview == "标题 正文"

    repository.archive_note(note.name)

    assert repository.list_archived_notes()[0].preview == "标题 正文"


def test_note_previews_hide_folded_markers(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    note = repository.create_note("记录")
    (tmp_path / note.name).write_text(
        "# <!-- bitty-folded --> 标题\n- <!-- bitty-folded --> 父项\n  - 子项",
        encoding="utf-8",
    )

    assert repository.list_notes()[0].preview == "标题 父项 子项"


def test_note_previews_hide_text_highlight_markers(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    note = repository.create_note("记录")
    (tmp_path / note.name).write_text(
        "# 标题\n1. =={red}2313==\n- ==默认高亮==",
        encoding="utf-8",
    )

    assert repository.list_notes()[0].preview == "标题 2313 默认高亮"

    repository.archive_note(note.name)

    assert repository.list_archived_notes()[0].preview == "标题 2313 默认高亮"


def test_front_matter_is_hidden_from_open_and_previews(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    path = tmp_path / "彩色.md"
    path.write_text(
        "---\ncustom: keep\nbitty-background: rose\n---\n\n\n# 正文标题\n内容",
        encoding="utf-8",
    )

    opened = repository.open_note(path.name)
    summary = repository.list_notes()[0]

    assert opened.content == "# 正文标题\n内容"
    assert opened.background == "rose"
    assert summary.preview == "正文标题 内容"
    assert summary.background == "rose"


def test_save_writes_background_and_preserves_other_front_matter(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    path = tmp_path / "彩色.md"
    path.write_text("---\ncustom: keep\n---\n\n正文", encoding="utf-8")
    opened = repository.open_note(path.name)

    result = repository.save_note(
        path.name,
        "更新",
        opened.revision,
        has_bom=False,
        newline="\n",
        background="mint",
    )

    assert result.status == "saved"
    assert path.read_text(encoding="utf-8") == (
        "---\ncustom: keep\nbitty-background: mint\n---\n\n更新"
    )


def test_conflict_returns_external_body_and_background(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    opened = repository.create_note("记录")
    path = tmp_path / opened.name
    path.write_text(
        "---\nbitty-background: sky\n---\n\n外部内容", encoding="utf-8"
    )

    conflict = repository.save_note(
        opened.name,
        "本地内容",
        opened.revision,
        has_bom=False,
        newline="\n",
        background="rose",
    )

    assert conflict.status == "conflict"
    assert conflict.external_content == "外部内容"
    assert conflict.external_background == "sky"

def test_save_detects_external_change_before_overwrite(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    opened = repository.create_note("记录")
    path = tmp_path / opened.name
    path.write_text("外部内容", encoding="utf-8")

    conflict = repository.save_note(
        opened.name,
        "本地内容",
        opened.revision,
        has_bom=False,
        newline="\n",
    )

    assert conflict.status == "conflict"
    assert conflict.external_content == "外部内容"
    assert path.read_text(encoding="utf-8") == "外部内容"


def test_save_preserves_bom_and_crlf(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    path = tmp_path / "格式.md"
    path.write_bytes(b"\xef\xbb\xbfline 1\r\nline 2\r\n")
    opened = repository.open_note(path.name)

    result = repository.save_note(
        path.name,
        "更新 1\n更新 2\n",
        opened.revision,
        has_bom=opened.has_bom,
        newline=opened.newline,
    )

    assert result.status == "saved"
    assert path.read_bytes() == b"\xef\xbb\xbf\xe6\x9b\xb4\xe6\x96\xb0 1\r\n\xe6\x9b\xb4\xe6\x96\xb0 2\r\n"


def test_archive_never_overwrites_existing_file(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    note = repository.create_note("记录")
    archive = tmp_path / "Archive"
    archive.mkdir()
    (archive / note.name).write_text("旧内容", encoding="utf-8")

    archived_name = repository.archive_note(note.name)

    assert archived_name == "记录 (2).md"
    assert (archive / note.name).read_text(encoding="utf-8") == "旧内容"
    assert (archive / archived_name).exists()


def test_trash_note_moves_active_note_to_recycle_bin(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    note = repository.create_note("记录")
    recycled: list[Path] = []

    def fake_trash(path: Path) -> None:
        recycled.append(path)
        path.unlink()

    repository.trash_note(note.name, fake_trash)

    assert recycled == [tmp_path / note.name]
    assert repository.list_notes() == []


def test_list_restore_and_delete_archived_notes(tmp_path: Path) -> None:
    repository = NotesRepository(tmp_path)
    note = repository.create_note("记录")
    (tmp_path / note.name).write_text("归档正文", encoding="utf-8")
    archived_name = repository.archive_note(note.name)

    archived = repository.list_archived_notes()

    assert [(item.name, item.preview) for item in archived] == [(archived_name, "归档正文")]

    repository.create_note("记录")
    restored_name = repository.restore_archived_note(archived_name)

    assert restored_name == "记录 (2).md"
    assert (tmp_path / restored_name).read_text(encoding="utf-8") == "归档正文"

    repository.archive_note(restored_name)
    recycled: list[Path] = []

    def fake_trash(path: Path) -> None:
        recycled.append(path)
        path.unlink()

    repository.delete_archived_note(restored_name, fake_trash)

    assert recycled == [tmp_path / "Archive" / restored_name]
    assert repository.list_archived_notes() == []


def test_legacy_archive_directory_is_renamed(tmp_path: Path) -> None:
    legacy_archive = tmp_path / "归档"
    legacy_archive.mkdir()
    (legacy_archive / "旧记录.md").write_text("旧正文", encoding="utf-8")

    repository = NotesRepository(tmp_path)
    assert legacy_archive.exists()
    repository.import_legacy_archive()

    assert not legacy_archive.exists()
    assert (tmp_path / "Archive" / "旧记录.md").read_text(encoding="utf-8") == "旧正文"
    assert [note.name for note in repository.list_archived_notes()] == ["旧记录.md"]


def test_legacy_archive_is_merged_without_overwriting(tmp_path: Path) -> None:
    archive = tmp_path / "Archive"
    legacy_archive = tmp_path / "归档"
    archive.mkdir()
    legacy_archive.mkdir()
    (archive / "记录.md").write_text("新目录", encoding="utf-8")
    (legacy_archive / "记录.md").write_text("旧目录", encoding="utf-8")

    NotesRepository(tmp_path).import_legacy_archive()

    assert not legacy_archive.exists()
    assert (archive / "记录.md").read_text(encoding="utf-8") == "新目录"
    assert (archive / "记录 (2).md").read_text(encoding="utf-8") == "旧目录"


def test_unchanged_note_summaries_do_not_reread_every_file(tmp_path, monkeypatch):
    repository = NotesRepository(tmp_path)
    note = repository.create_note("Cache")
    original_read = Path.read_bytes
    reads = []
    def read(path):
        reads.append(path.name)
        return original_read(path)
    monkeypatch.setattr(Path, "read_bytes", read)
    assert repository.list_notes() == repository.list_notes()
    assert reads == [note.name]
    (tmp_path / note.name).write_text("updated preview", encoding="utf-8")
    assert repository.list_notes()[0].preview == "updated preview"
    assert reads == [note.name, note.name]


def test_summary_cache_retries_transient_reads_without_metadata_changes(tmp_path, monkeypatch):
    repository = NotesRepository(tmp_path)
    (tmp_path / "Retry.md").write_text("readable content", encoding="utf-8")
    read = Path.read_bytes
    calls = []
    def sometimes_locked(path):
        calls.append(path)
        if len(calls) == 1:
            raise PermissionError("temporarily locked")
        return read(path)
    monkeypatch.setattr(Path, "read_bytes", sometimes_locked)
    assert repository.list_notes()[0].preview != "readable content"
    assert repository.list_notes()[0].preview == "readable content"
    assert len(calls) == 2


def test_listing_skips_a_file_deleted_during_the_scan(tmp_path, monkeypatch):
    repository = NotesRepository(tmp_path)
    (tmp_path / "Kept.md").write_text("kept", encoding="utf-8")
    disappearing = tmp_path / "Disappearing.md"
    disappearing.write_text("removed during read", encoding="utf-8")
    read = Path.read_bytes
    def remove_during_read(path):
        if path == disappearing:
            path.unlink()
        return read(path)
    monkeypatch.setattr(Path, "read_bytes", remove_during_read)
    assert [note.name for note in repository.list_notes()] == ["Kept.md"]


def test_missing_note_errors_are_distinct_from_temporary_access_errors(tmp_path, monkeypatch):
    from desktop_notes.errors import NoteNotFoundError
    repository = NotesRepository(tmp_path)
    with pytest.raises(NoteNotFoundError):
        repository.open_note("Missing.md")
    (tmp_path / "Locked.md").write_text("content", encoding="utf-8")
    monkeypatch.setattr(Path, "read_bytes", lambda _path: (_ for _ in ()).throw(PermissionError("locked")))
    with pytest.raises(UserVisibleError) as error:
        repository.open_note("Locked.md")
    assert not isinstance(error.value, NoteNotFoundError)
