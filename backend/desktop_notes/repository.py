from __future__ import annotations

import hashlib
import heapq
import os
import re
import tempfile
import threading
from collections.abc import Callable, Iterator, Sequence
from datetime import date
from pathlib import Path

from .errors import NoteNotFoundError, UserVisibleError
from .file_io import replace_staged_file
from .i18n import text as message
from .models import NoteSummary, OpenedNote, SaveResult
from .note_document import parse_note_document, render_note_document

_INVALID_FILENAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_TEXT_HIGHLIGHT_MARKUP = re.compile(
    r"==(?:\{(?:red|yellow|blue|green)\}|(?!\{))(.*?)=="
)
_MARKDOWN_MARKERS = re.compile(
    r"^(?:#{1,6}\s+|(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)|"
    r"(?:\*\*|~~|(?<!\*)\*(?!\*)|(?<!\w)_{1,2}(?!\s)|(?<!\s)_{1,2}(?!\w))"
)
_RESERVED_NAMES = {
    "CON",
    "PRN",
    "AUX",
    "NUL",
    *(f"COM{number}" for number in range(1, 10)),
    *(f"LPT{number}" for number in range(1, 10)),
}
ARCHIVE_DIRECTORY = "Archive"
_LEGACY_ARCHIVE_DIRECTORY = "归档"


def content_revision(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _decode_utf8(data: bytes, name: str) -> tuple[str, bool, str]:
    has_bom = data.startswith(b"\xef\xbb\xbf")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise UserVisibleError(message(
            f'“{name}” is not a supported UTF-8 file. Overwriting was prevented.',
            f"“{name}”不是受支持的 UTF-8 文件，已阻止覆盖。",
        )) from error
    newline = "\r\n" if "\r\n" in text else "\n"
    return text.replace("\r\n", "\n").replace("\r", "\n"), has_bom, newline


def _encode_utf8(content: str, has_bom: bool, newline: str) -> bytes:
    normalized = content.replace("\r\n", "\n").replace("\r", "\n")
    if newline == "\r\n":
        normalized = normalized.replace("\n", "\r\n")
    prefix = b"\xef\xbb\xbf" if has_bom else b""
    return prefix + normalized.encode("utf-8")


def _preview_text(text: str) -> str:
    """Match the editor's comment boundaries, including escaped openers."""
    if "<!--" not in text:
        return text
    pieces = []
    start = 0
    while (opener := text.find("<!--", start)) >= 0:
        end = text.find("-->", opener + 4)
        if end < 0:
            break
        prefix = text[start:opener]
        literal = prefix.rstrip("\\")
        escapes = len(prefix) - len(literal)
        pieces.append(literal + "\\" * (escapes // 2))
        if escapes % 2:
            pieces.append(text[opener:end + 3])
        start = end + 3
    pieces.append(text[start:])
    return "".join(pieces)


def _plain_preview(text: str) -> str:
    preview_lines: list[str] = []
    for raw_line in _preview_text(text).splitlines():
        line = _TEXT_HIGHLIGHT_MARKUP.sub(r"\1", raw_line.strip())
        line = _MARKDOWN_MARKERS.sub("", line).strip()
        if line and line not in ("-", "+", "*"):
            preview_lines.append(line)
        if len(preview_lines) == 3:
            break
    preview = " ".join(preview_lines)
    return preview if len(preview) <= 120 else f"{preview[:119]}…"


def _move_exclusive(source: Path, target: Path) -> None:
    """Never replace a destination created after the name was chosen."""
    if os.name == "nt":
        source.rename(target)
        return
    os.link(source, target)
    try:
        source.unlink()
    except OSError:
        if source.samefile(target):
            target.unlink()
        raise


def _external_change(data: bytes | None, name: str) -> SaveResult:
    if data is None:
        return SaveResult(status="missing")
    external, bom, newline = _decode_utf8(data, name)
    document = parse_note_document(external)
    return SaveResult(
        status="conflict", revision=content_revision(data),
        external_content=document.content, has_bom=bom, newline=newline,
        external_background=document.background, header=document.header,
    )


class NotesRepository:
    """Owns all filesystem rules for notes below one root directory."""

    def __init__(
        self, root: Path, *,
        reserved_names: Callable[[], set[str]] = set, lock: threading.RLock | None = None,
    ):
        self.root = root.resolve()
        self._lock = lock or threading.RLock()
        self._reserved_names = reserved_names
        self._summary_cache: dict[Path, tuple[tuple[int, int, int, int], NoteSummary]] = {}
        self.root.mkdir(parents=True, exist_ok=True)

    def list_notes(
        self, *, pinned: Sequence[str] = (), exclude: str = "", limit: int | None = None,
    ) -> list[NoteSummary]:
        return self._list_directory(self.root, pinned=pinned, exclude=exclude, limit=limit)

    def list_archived_notes(self) -> list[NoteSummary]:
        archive = self.root / ARCHIVE_DIRECTORY
        if not archive.is_dir() or archive.is_symlink() or archive.is_junction():
            return []
        return self._list_directory(archive)

    @staticmethod
    def _note_files(directory: Path, exclude: str) -> Iterator[tuple[str, os.stat_result]]:
        excluded = exclude.casefold()
        with os.scandir(directory) as entries:
            for entry in entries:
                if entry.name.casefold() == excluded or Path(entry.name).suffix.lower() != ".md":
                    continue
                try:
                    if entry.is_symlink() or not entry.is_file(follow_symlinks=False):
                        continue
                    yield entry.name, entry.stat(follow_symlinks=False)
                except FileNotFoundError:
                    continue

    def _list_directory(
        self, directory: Path, *, pinned: Sequence[str] = (), exclude: str = "", limit: int | None = None,
    ) -> list[NoteSummary]:
        order = {name.casefold(): i for i, name in enumerate(pinned)}

        def rank(item: tuple[str, os.stat_result]) -> tuple[int, int, str]:
            name, stat = item
            key = name.casefold()
            return order.get(key, len(pinned)), -(stat.st_mtime_ns // 1_000_000), key

        with self._lock:
            # Quick open shares the Home order, but needs only five file bodies.
            entries = self._note_files(directory, exclude)
            files = sorted(entries, key=rank) if limit is None else heapq.nsmallest(limit, entries, key=rank)
            notes = []
            seen = set()
            for name, stat in files:
                path = directory / name
                seen.add(path)
                summary = self._summary(path, stat)
                if summary is not None:
                    notes.append(summary)
            if limit is None and not exclude:
                for path in list(self._summary_cache):
                    if path.parent == directory and path not in seen:
                        self._summary_cache.pop(path, None)
            return notes

    def _summary(self, path: Path, stat: os.stat_result) -> NoteSummary | None:
        signature = (stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size, stat.st_ino)
        cached = self._summary_cache.get(path)
        if cached is not None and cached[0] == signature and cached[1].name == path.name:
            return cached[1]
        self._summary_cache.pop(path, None)
        modified = stat.st_mtime_ns // 1_000_000
        try:
            text, _, _ = _decode_utf8(path.read_bytes(), path.name)
            document = parse_note_document(text)
            preview = _plain_preview(document.content)
        except FileNotFoundError:
            return None
        except (OSError, UserVisibleError):
            # Retry transient failures even when the file metadata is unchanged.
            return NoteSummary(path.name, message("Couldn't read this file", "无法读取此文件"), modified)
        summary = NoteSummary(path.name, preview, modified, document.background)
        self._summary_cache[path] = (signature, summary)
        return summary

    def create_note(self, requested_name: str) -> OpenedNote:
        return self.create_copy(requested_name, b"")

    def create_copy(self, requested_name: str, data: bytes) -> OpenedNote:
        with self._lock:
            target = self._unique_path(self.root, self._safe_filename(requested_name))
            return self._create_exact(target, data)

    def _create_exact(self, target: Path, data: bytes) -> OpenedNote:
        opened = self._decode_note(target, data)
        # Stage before exposing a .md file. A failed write must never unlink a file
        # another editor created after our name check.
        self._atomic_write(target, data, expected=None)
        return opened

    def duplicate_note(
        self, name: str, requested_name: str, expected_revision: str | None = None,
    ) -> OpenedNote:
        with self._lock:
            source = self._note_path(name)
            try:
                data = source.read_bytes()
            except OSError as error:
                raise UserVisibleError(message(
                    f"Couldn't copy the note: {error}", f"复制记录失败：{error}",
                )) from error
            if expected_revision and content_revision(data) != expected_revision:
                raise UserVisibleError(message(
                    "The original changed. Reload it before saving a copy.",
                    "原便签已被修改，请先重新载入再另存。",
                ))
            return self.create_copy(requested_name, data)

    def copy_draft(
        self, requested_name: str, content: str, has_bom: bool, newline: str,
        background: str, header: str = "",
    ) -> OpenedNote:
        rendered = render_note_document(parse_note_document(header), content, background)
        return self.create_copy(requested_name, _encode_utf8(rendered, has_bom, newline))

    def open_archived_note(self, name: str) -> OpenedNote:
        with self._lock:
            return self._open_path(self._archived_note_path(name))

    def rename_note(self, name: str, requested_name: str) -> OpenedNote:
        source = self._note_path(name)
        with self._lock:
            if not source.is_file():
                raise UserVisibleError(message(
                    f'The note “{name}” no longer exists.',
                    f"记录“{name}”已经不存在。",
                ))
            target_name = self._safe_filename(requested_name)
            if target_name == source.name:
                return self._open_path(source)
            if (target_name.casefold() != source.name.casefold()
                    and target_name.casefold() in self._existing_names(self.root)):
                raise UserVisibleError(message(
                    f'A note named “{target_name}” already exists.',
                    f"已存在名为“{target_name}”的记录。",
                ))
            target = self.root / target_name
            try:
                self._open_path(source)
                _move_exclusive(source, target)
            except OSError as error:
                raise UserVisibleError(message(
                    f"Couldn't rename the note: {error}",
                    f"无法重命名记录：{error}",
                )) from error
            return self._open_path(target)

    def open_note(self, name: str) -> OpenedNote:
        with self._lock:
            return self._open_path(self._note_path(name))

    def ensure_agent_instructions(self, template: bytes) -> str:
        with self._lock:
            target = self._note_path("AGENTS.md")
            if target.exists():
                return self._open_path(target).name
            if target.name.casefold() in self._existing_names(self.root):
                raise UserVisibleError(message("Check the open AGENTS.md first.", "请先检查已打开的 AGENTS.md。"))
            return self._create_exact(target, template).name

    def file_stamp(self, name: str) -> tuple[int, int, int]:
        stat = self._note_path(name).stat()
        return stat.st_mtime_ns, stat.st_size, stat.st_ino

    def save_note(
        self,
        name: str,
        content: str,
        expected_revision: str,
        *,
        has_bom: bool,
        newline: str,
        background: str = "default",
        force: bool = False,
    ) -> SaveResult:
        path = self._note_path(name)
        with self._lock:
            if not path.is_file():
                return SaveResult(status="missing")
            try:
                current_data = path.read_bytes()
            except OSError as error:
                raise UserVisibleError(message(
                    f'Couldn\'t read “{name}”: {error}', f"无法读取“{name}”：{error}"
                )) from error

            current_revision = content_revision(current_data)
            # "Overwrite" authorizes only the exact external version just shown.
            if current_revision != expected_revision:
                return _external_change(current_data, name)

            current, _, _ = _decode_utf8(current_data, name)
            rendered = render_note_document(
                parse_note_document(current), content, background
            )
            encoded = _encode_utf8(rendered, has_bom, newline)
            if encoded == current_data:
                return SaveResult(status="unchanged", revision=current_revision)

            written, changed = self._atomic_write(path, encoded, current_data)
            if not written:
                return _external_change(changed, name)
            return SaveResult(
                status="saved", revision=content_revision(encoded),
                header=parse_note_document(rendered).header,
            )

    def recreate_note(
        self,
        name: str,
        content: str,
        *,
        has_bom: bool,
        newline: str,
        background: str = "default",
        header: str = "",
    ) -> OpenedNote:
        path = self._note_path(name)
        with self._lock:
            if path.exists():
                raise UserVisibleError(message(
                    f'“{name}” has reappeared. Return home and open it again.',
                    f"“{name}”已经重新出现，请返回主页后再打开。",
                ))
            rendered = render_note_document(
                parse_note_document(header), content, background
            )
            return self._create_exact(path, _encode_utf8(rendered, has_bom, newline))

    def archive_note(self, name: str) -> str:
        source = self._note_path(name)
        with self._lock:
            if not source.is_file():
                raise UserVisibleError(message(
                    f'The note “{name}” no longer exists.', f"记录“{name}”已经不存在。"
                ))
            archive_dir = self._archived_note_path(name).parent
            try:
                archive_dir.mkdir(exist_ok=True)
                target = self._unique_path(archive_dir, source.name)
                _move_exclusive(source, target)
            except OSError as error:
                raise UserVisibleError(message(
                    f"Couldn't archive the note: {error}", f"归档失败：{error}"
                )) from error
            return target.name

    def trash_note(self, name: str, trash_file: Callable[[Path], None]) -> None:
        source = self._note_path(name)
        with self._lock:
            if not source.is_file():
                raise UserVisibleError(message(
                    f'The note “{name}” no longer exists.', f"记录“{name}”已经不存在。"
                ))
            try:
                trash_file(source)
            except OSError as error:
                raise UserVisibleError(message(
                    f"Couldn't move the note to the Recycle Bin: {error}",
                    f"移至回收站失败：{error}",
                )) from error

    def restore_archived_note(self, name: str) -> str:
        source = self._archived_note_path(name)
        with self._lock:
            if not source.is_file():
                raise UserVisibleError(message(
                    f'The archived note “{name}” no longer exists.',
                    f"归档记录“{name}”已经不存在",
                ))
            try:
                target = self._unique_path(self.root, source.name)
                _move_exclusive(source, target)
            except OSError as error:
                raise UserVisibleError(message(
                    f"Couldn't restore the note: {error}", f"还原失败：{error}"
                )) from error
            return target.name

    def delete_archived_note(self, name: str, trash_file: Callable[[Path], None]) -> None:
        source = self._archived_note_path(name)
        with self._lock:
            if not source.is_file():
                raise UserVisibleError(message(
                    f'The archived note “{name}” no longer exists.',
                    f"归档记录“{name}”已经不存在",
                ))
            try:
                trash_file(source)
            except OSError as error:
                raise UserVisibleError(message(
                    f"Couldn't delete the note: {error}", f"删除失败：{error}"
                )) from error

    def _open_path(self, path: Path) -> OpenedNote:
        try:
            data = path.read_bytes()
        except FileNotFoundError as error:
            raise NoteNotFoundError(message(
                f'The note “{path.name}” no longer exists.',
                f"记录“{path.name}”已经不存在。",
            )) from error
        except OSError as error:
            raise UserVisibleError(message(
                f'Couldn\'t open “{path.name}”: {error}',
                f"无法打开“{path.name}”：{error}",
            )) from error
        return self._decode_note(path, data)

    @staticmethod
    def _decode_note(path: Path, data: bytes) -> OpenedNote:
        text, has_bom, newline = _decode_utf8(data, path.name)
        document = parse_note_document(text)
        return OpenedNote(
            path.name,
            document.content,
            content_revision(data),
            has_bom,
            newline,
            document.background,
            document.header,
        )

    def _note_path(self, name: str) -> Path:
        if not name or name != Path(name).name or Path(name).suffix.lower() != ".md":
            raise UserVisibleError(message("The note filename is invalid.", "记录文件名无效。"))
        candidate = self.root / name
        if candidate.is_symlink() or candidate.parent.resolve() != self.root:
            raise UserVisibleError(message(
                "The note path is outside the storage folder.", "记录路径超出保存目录。"
            ))
        return candidate

    def _archived_note_path(self, name: str) -> Path:
        if not name or name != Path(name).name or Path(name).suffix.lower() != ".md":
            raise UserVisibleError(message(
                "The archived note filename is invalid.", "归档记录文件名无效"
            ))
        archive_dir = self.root / ARCHIVE_DIRECTORY
        if archive_dir.is_symlink() or archive_dir.is_junction():
            raise UserVisibleError(message("The archive folder is invalid.", "归档目录无效"))
        candidate = archive_dir / name
        if candidate.is_symlink() or candidate.parent.resolve() != archive_dir.resolve():
            raise UserVisibleError(message(
                "The archived note path is outside the archive folder.",
                "归档记录路径超出归档目录",
            ))
        return candidate

    def legacy_notes(self) -> list[Path]:
        legacy = self.root / _LEGACY_ARCHIVE_DIRECTORY
        if not legacy.is_dir() or legacy.is_symlink() or legacy.is_junction():
            return []
        return [
            path for path in legacy.iterdir()
            if not path.is_symlink() and path.is_file() and path.suffix.lower() == ".md"
        ]

    def import_legacy_archive(self) -> None:
        with self._lock:
            self._migrate_legacy_archive_directory()

    def _migrate_legacy_archive_directory(self) -> None:
        legacy = self.root / _LEGACY_ARCHIVE_DIRECTORY
        archive = self.root / ARCHIVE_DIRECTORY
        if not legacy.is_dir() or legacy.is_symlink() or legacy.is_junction():
            return
        try:
            for source in self.legacy_notes():
                if archive.is_symlink() or archive.is_junction():
                    raise OSError(f"{archive} is not a valid directory")
                archive.mkdir(exist_ok=True)
                target = self._unique_path(archive, source.name)
                _move_exclusive(source, target)
            if not any(legacy.iterdir()):
                legacy.rmdir()
        except OSError as error:
            raise UserVisibleError(message(
                f"Couldn't migrate the legacy archive folder: {error}",
                f"无法迁移旧归档目录：{error}",
            )) from error

    def _safe_filename(self, requested_name: str) -> str:
        value = requested_name.strip()
        if value.lower().endswith(".md"):
            value = value[:-3]
        value = _INVALID_FILENAME.sub("-", value).strip().rstrip(". ")
        if not value:
            value = date.today().isoformat()
        if value.split(".", 1)[0].upper() in _RESERVED_NAMES:
            first, dot, remainder = value.partition(".")
            value = f"{first}-{dot}{remainder}"
        value = value[:100].rstrip(". ") or date.today().isoformat()
        return f"{value}.md"

    def _existing_names(self, directory: Path) -> set[str]:
        existing = {entry.name.casefold() for entry in os.scandir(directory)}
        if directory == self.root:
            # An open note missing on disk may still have a recoverable draft.
            existing.update(self._reserved_names())
        return existing

    def _unique_path(self, directory: Path, filename: str) -> Path:
        existing = self._existing_names(directory)
        candidate = filename
        stem = Path(filename).stem
        suffix = Path(filename).suffix
        index = 2
        while candidate.casefold() in existing:
            candidate = f"{stem} ({index}){suffix}"
            index += 1
        return directory / candidate

    @staticmethod
    def _atomic_write(
        path: Path, data: bytes, expected: bytes | None,
    ) -> tuple[bool, bytes | None]:
        temp_path: Path | None = None
        try:
            descriptor, raw_temp_path = tempfile.mkstemp(
                prefix=f".{path.name}.", suffix=".tmp", dir=path.parent
            )
            temp_path = Path(raw_temp_path)
            with os.fdopen(descriptor, "wb") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            if expected is None:
                _move_exclusive(temp_path, path)
                return True, None
            return replace_staged_file(temp_path, path, expected=expected)
        except OSError as error:
            raise UserVisibleError(message(
                f'Couldn\'t save “{path.name}”: {error}',
                f"保存“{path.name}”失败：{error}",
            )) from error
        finally:
            if temp_path is not None:
                temp_path.unlink(missing_ok=True)
