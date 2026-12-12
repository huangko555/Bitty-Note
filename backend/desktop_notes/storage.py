from __future__ import annotations

import hashlib
import shutil
import tempfile
from collections.abc import Callable
from pathlib import Path

from .config import AppConfig, ConfigStore
from .errors import UserVisibleError
from .i18n import text as message
from .models import MigrationResult
from .repository import ARCHIVE_DIRECTORY, _move_exclusive


def _digest(path: Path) -> str:
    hasher = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            hasher.update(chunk)
    return hasher.hexdigest()


def _validate_archive(root: Path) -> None:
    archive = root / ARCHIVE_DIRECTORY
    if archive.is_symlink() or archive.is_junction() or (archive.exists() and not archive.is_dir()):
        raise UserVisibleError(message(
            "Archive must be a regular folder inside the storage folder.",
            "Archive 必须是保存目录中的普通文件夹。",
        ))


def _remap_config(config: AppConfig, target: Path, renamed: list[tuple[str, str]]) -> dict:
    names = {old.casefold(): new for old, new in renamed if Path(old).parent == Path(".")}

    def remap(name: str) -> str:
        return names.get(name.casefold(), name)

    return {
        "save_dir": str(target),
        "pinned_notes": [remap(name) for name in config.pinned_notes],
        "open_note_windows": {remap(k): v for k, v in config.open_note_windows.items()},
        "note_window_sizes": {remap(k): v for k, v in config.note_window_sizes.items()},
        "reading_positions": {remap(k): v for k, v in config.reading_positions.items()},
    }


class StorageManager:
    """Performs a verified storage switch and only then recycles old files."""

    def __init__(
        self,
        config_store: ConfigStore,
        trash_file: Callable[[Path], None],
    ):
        self.config_store = config_store
        self.trash_file = trash_file

    def _plan(self, target_directory: Path) -> tuple[Path, Path, list[tuple[Path, Path]]]:
        source = Path(self.config_store.config.save_dir).resolve()
        target = target_directory.resolve()
        if source == target:
            raise UserVisibleError(message(
                "The new storage folder is the same as the current folder.",
                "新保存目录与当前目录相同",
            ))
        if target.is_relative_to(source) or source.is_relative_to(target):
            raise UserVisibleError(message(
                "The old and new storage folders cannot contain each other.",
                "新旧保存目录不能互相包含",
            ))

        _validate_archive(source)
        _validate_archive(target)
        reserved = {str(relative).casefold() for _, relative in self._managed_files(target)}
        files = [
            (path, self._unique_relative(target, relative, reserved))
            for path, relative in self._managed_files(source)
        ]
        return source, target, files

    @staticmethod
    def _summary(source: Path, target: Path, files: list[tuple[Path, Path]]) -> dict:
        active = sum(1 for path, _ in files if path.parent == source)
        signature = hashlib.sha256(f"{source}\0{target}\0".encode("utf-8"))
        for path, destination in files:
            signature.update(f"{path}\0{destination}\0".encode("utf-8"))
        return {
            "plan_id": signature.hexdigest(),
            "note_count": active,
            "archive_count": len(files) - active,
            "renamed_files": [
                [str(path.relative_to(source)), str(relative)]
                for path, relative in files if path.name != relative.name
            ],
        }

    def preview(self, target_directory: Path) -> dict:
        return self._summary(*self._plan(target_directory))

    def migrate(self, target_directory: Path, preview: dict | None = None) -> MigrationResult:
        source, target, files = self._plan(target_directory)
        summary = self._summary(source, target, files)
        if preview is not None and preview != summary:
            raise UserVisibleError(message(
                "The folder changed. Review the move again.", "目录内容已变化，请重新确认迁移范围。",
            ))
        renamed = [(old, new) for old, new in summary["renamed_files"]]
        target.mkdir(parents=True, exist_ok=True)
        stage = Path(tempfile.mkdtemp(prefix=".desktop-notes-migration-", dir=target))
        plans: list[tuple[Path, Path, Path, str]] = []
        committed: list[tuple[Path, str]] = []
        switched = False
        try:
            for source_file, final_relative in files:
                if source_file.is_symlink() or not source_file.resolve().is_relative_to(source):
                    raise UserVisibleError(message("Source path changed.", "来源路径已改变。"))
                staged_file = stage / final_relative
                staged_file.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source_file, staged_file)
                digest = _digest(staged_file)
                if _digest(source_file) != digest:
                    raise UserVisibleError(message(
                        f"Migration verification failed: {source_file.name}",
                        f"迁移校验失败：{source_file.name}",
                    ))
                plans.append((source_file, staged_file, target / final_relative, digest))

            for _, staged_file, final_file, _digest_value in plans:
                _validate_archive(target)
                if not final_file.parent.resolve().is_relative_to(target):
                    raise UserVisibleError(message("The target path is outside the storage folder.", "目标路径超出保存目录。"))
                final_file.parent.mkdir(parents=True, exist_ok=True)
                self._commit_copy(staged_file, final_file)
                committed.append((final_file, _digest_value))

            _validate_archive(source)
            _validate_archive(target)
            for old, _, new, digest in plans:
                if (new.is_symlink() or old.is_symlink()
                        or _digest(new) != digest or _digest(old) != digest):
                    raise UserVisibleError(message(
                        f"File changed before switching: {old.name}", f"切换目录前文件已变化：{old.name}",
                    ))
            if {path for path, _ in self._managed_files(source)} != {path for path, _ in files}:
                raise UserVisibleError(message("Source files changed.", "来源文件已变化，请重试。"))
            self.config_store.modify(lambda config: _remap_config(config, target, renamed))
            switched = True
            retained: list[str] = []
            recycled_count = 0
            for source_file, _, destination, digest in plans:
                try:
                    _validate_archive(source)
                    _validate_archive(target)
                    if (source_file.is_symlink() or destination.is_symlink()
                            or _digest(source_file) != digest or _digest(destination) != digest):
                        retained.append(str(source_file))
                        continue
                    self.trash_file(source_file)
                    recycled_count += 1
                except Exception:
                    # Recycling is best-effort after the verified switch. Never
                    # degrade to permanent deletion or roll back the new copy.
                    retained.append(str(source_file))

            # Files created by another editor during the configuration switch
            # were outside the approved plan. Leave them where they are and report them.
            try:
                known = {path for path, _ in files}
                retained.extend(str(path) for path, _ in self._managed_files(source) if path not in known)
            except OSError:
                retained.append(str(source))

            return MigrationResult(
                len(plans), recycled_count, tuple(retained), tuple(renamed)
            )
        except (UserVisibleError, OSError) as error:
            retained = [] if switched else self._rollback(committed)
            if not retained and isinstance(error, UserVisibleError):
                raise
            detail = str(error) if isinstance(error, UserVisibleError) else message(
                f"Couldn't migrate the storage folder: {error}",
                f"迁移保存目录失败：{error}",
            )
            if retained:
                detail += message(
                    "\nThese files were left in the destination folder:\n",
                    "\n目标目录中仍保留了以下文件：\n",
                ) + "\n".join(retained)
            raise UserVisibleError(detail) from error
        finally:
            shutil.rmtree(stage, ignore_errors=True)

    @staticmethod
    def _commit_copy(staged: Path, final: Path) -> None:
        # Staging is inside the target filesystem. Publish only a complete file
        # and do not replace any destination created since the preview.
        _move_exclusive(staged, final)

    @staticmethod
    def _managed_files(root: Path) -> list[tuple[Path, Path]]:
        managed: list[tuple[Path, Path]] = []
        if root.exists():
            for item in root.iterdir():
                if item.is_file() and not item.is_symlink() and item.suffix.lower() == ".md":
                    managed.append((item, Path(item.name)))
            archive = root / ARCHIVE_DIRECTORY
            if archive.is_dir() and not archive.is_symlink() and not archive.is_junction():
                for item in archive.iterdir():
                    if item.is_file() and not item.is_symlink() and item.suffix.lower() == ".md":
                        managed.append(
                            (item, Path(ARCHIVE_DIRECTORY) / item.relative_to(archive))
                        )
        return sorted(managed, key=lambda pair: str(pair[1]).casefold())

    @staticmethod
    def _unique_relative(target: Path, relative: Path, reserved: set[str]) -> Path:
        parent = relative.parent
        stem = relative.stem
        suffix = relative.suffix
        candidate = relative
        index = 2
        while (target / candidate).exists() or str(candidate).casefold() in reserved:
            candidate = parent / f"{stem} ({index}){suffix}"
            index += 1
        reserved.add(str(candidate).casefold())
        return candidate

    @staticmethod
    def _rollback(committed: list[tuple[Path, str]]) -> list[str]:
        retained = []
        for path, digest in reversed(committed):
            try:
                if (path.is_symlink() or path.parent.is_symlink()
                        or path.parent.is_junction() or _digest(path) != digest):
                    retained.append(str(path))
                else:
                    path.unlink(missing_ok=True)
            except FileNotFoundError:
                pass
            except OSError:
                retained.append(str(path))
        return retained
