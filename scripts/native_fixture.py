"""Isolate source-driven Windows smoke tests from the user's notes and settings."""

import os
import uuid
from pathlib import Path

from desktop_notes.config import ConfigStore


def prepare_profile(language: str) -> ConfigStore:
    profile = Path(__file__).resolve().parents[1] / "tmp" / "native-e2e" / uuid.uuid4().hex
    notes = profile / "notes"
    notes.mkdir(parents=True)
    os.environ["LOCALAPPDATA"] = str(profile)
    os.environ["BITTY_TEST_INSTANCE"] = profile.name
    # pywebview must know the real cache path to clear it on normal exit.
    os.environ.pop("WEBVIEW2_USER_DATA_FOLDER", None)
    os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = "--disable-background-networking"
    store = ConfigStore(profile / "DesktopNotes" / "config.json", notes)
    store.update(
        save_dir=str(notes), language=language, autostart=False, ask_autostart=False,
        auto_update=False,
    )
    return store
