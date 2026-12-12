from __future__ import annotations

import pytest

from desktop_notes.config import DEFAULT_EDITOR_FONT
from desktop_notes.fonts import list_system_fonts
from scripts.build_ui_fonts import FONTS, characters, required_characters


def test_system_fonts_are_unique_and_include_default() -> None:
    fonts = list_system_fonts()

    assert DEFAULT_EDITOR_FONT in fonts
    assert len(fonts) == len(set(fonts))
    assert all(font and not font.startswith("@") for font in fonts)


@pytest.mark.parametrize(("name", "required"), required_characters().items())
def test_embedded_fonts_cover_ui_text(name: str, required: set[str]) -> None:
    missing = required - characters(FONTS / name)
    assert not missing, (
        f"{name} is missing {''.join(sorted(missing))!r}. "
        "Regenerate the subsets with scripts/build_ui_fonts.py (see docs/development.md)."
    )
