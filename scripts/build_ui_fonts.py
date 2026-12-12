"""Refresh the bundled UI font subsets from the original, uncompressed fonts."""
from __future__ import annotations

import argparse
import re
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont


ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web" / "src"
FONTS = WEB / "assets" / "fonts"
UI_FONTS = ("SarasaUiSC-Regular.woff2", "SarasaUiSC-SemiBold.woff2")
TITLES = "SmileySans-Titles.woff2"


def required_characters() -> dict[str, set[str]]:
    # Include messages from the Python bridge and symbols in HTML/CSS, not just
    # the translation table. User documents and development fixtures are not UI.
    files = [WEB.parent / "index.html", *(ROOT / "backend" / "desktop_notes").rglob("*.py")]
    files.extend(
        path for path in WEB.rglob("*")
        if path.suffix in {".ts", ".css"} and not path.name.endswith(".test.ts")
        and "test-support" not in path.parts and path.name != "browser-mock.ts"
    )
    ui = {chr(code) for code in range(32, 127)}
    for path in files:
        ui.update(c for c in path.read_text(encoding="utf-8-sig") if not c.isascii() and c.isprintable())

    messages = (WEB / "i18n.ts").read_text(encoding="utf-8")
    titles = re.findall(r'^\s*(?:home|archive|settings)Title:\s*"([^"]+)"', messages, re.MULTILINE)
    if len(titles) != 6:
        raise ValueError("Expected the home, archive and settings titles in both languages.")
    return {
        **dict.fromkeys(UI_FONTS, ui),
        TITLES: set("".join(titles)),
        "FuzzyBubbles-Bitty.woff2": set("Bitty"),
    }


def characters(path: Path) -> set[str]:
    with TTFont(path) as font:
        return set(map(chr, font.getBestCmap()))


def build(source: Path, target: Path, required: set[str], family: str, style: str) -> None:
    # Keep existing punctuation, Latin ranges and characters from earlier versions.
    chars = characters(target) | required
    with TTFont(source, recalcTimestamp=False) as font:
        missing = chars - set(map(chr, font.getBestCmap()))
        if missing:
            raise ValueError(f"{source.name} has no glyphs for {''.join(sorted(missing))!r}")
        options = subset.Options()
        options.layout_features = ["*"]
        options.name_IDs = [0, 5, 13, 14]
        subsetter = subset.Subsetter(options)
        subsetter.populate(text="".join(sorted(chars)))
        subsetter.subset(font)

        # Keep the original attribution, but give the modified fonts their own
        # family and PostScript names, including the CFF names in the title face.
        full = f"{family} {style}"
        postscript = f"{family.replace(' ', '')}-{style}"
        for key, value in {1: family, 2: style, 3: postscript, 4: full, 6: postscript}.items():
            font["name"].setName(value, key, 3, 1, 0x409)
        if "CFF " in font:
            cff = font["CFF "].cff
            cff.fontNames[0] = postscript
            cff.topDictIndex[0].FamilyName = family
            cff.topDictIndex[0].FullName = full

        font.flavor = "woff2"
        font.save(target)
        print(f"{target.name}: {len(chars)} characters")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Directory containing the original TTF and OTF files")
    source = parser.parse_args().source
    required = required_characters()
    for name in UI_FONTS:
        target = FONTS / name
        style = target.stem.split("-")[-1]
        build(source / target.with_suffix(".ttf").name, target, required[name], "Bitty UI", style)
    build(source / "SmileySans-Oblique.otf", FONTS / TITLES, required[TITLES], "Bitty Titles", "Regular")


if __name__ == "__main__":
    main()
