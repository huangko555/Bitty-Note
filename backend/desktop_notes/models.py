from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Literal

NoteBackground = Literal[
    "default", "sand", "peach", "rose", "lavender", "sky", "mint", "gray"
]


@dataclass(frozen=True)
class NoteSummary:
    name: str
    preview: str
    modified_ms: int
    background: NoteBackground = "default"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class OpenedNote:
    name: str
    content: str
    revision: str
    has_bom: bool
    newline: Literal["\n", "\r\n"]
    background: NoteBackground = "default"
    header: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class SaveResult:
    status: Literal["saved", "unchanged", "conflict", "missing"]
    revision: str | None = None
    external_content: str | None = None
    has_bom: bool = False
    newline: Literal["\n", "\r\n"] = "\n"
    external_background: NoteBackground = "default"
    header: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class MigrationResult:
    copied_count: int
    recycled_count: int
    retained_files: tuple[str, ...]
    renamed_files: tuple[tuple[str, str], ...] = ()

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["retained_files"] = list(self.retained_files)
        data["renamed_files"] = [list(pair) for pair in self.renamed_files]
        return data
