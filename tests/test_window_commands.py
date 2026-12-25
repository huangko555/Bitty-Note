from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from desktop_notes import cli
from desktop_notes.config import ConfigStore
from desktop_notes.window_commands import dispatch
from desktop_notes.window_coordinator import WindowCoordinator, WindowSession


@pytest.mark.parametrize("args", [
    [], ["open"], ["delete", "a.md"], ["close", "NUL.md"], ["open", r"..\a.md"],
    ["open", "Archive/a.md"], ["open", "x.md:stream.md"], ["open", "x.txt"],
    ["switch", "--from", "old.md", "--from", "new.md"], ["list", "extra"],
    ["close", "a\n.md"], ["open", "a" * 101 + ".md"],
])
def test_invalid_arguments_never_connect(args, monkeypatch):
    monkeypatch.setattr(cli.ipc, "running", lambda: pytest.fail("invalid input reached IPC"))
    assert cli.execute(cli.parse(args)) == {"ok": False, "error": "INVALID_ARGUMENT"}


def test_stopped_app_is_not_launched_for_list_or_close(monkeypatch):
    monkeypatch.setattr(cli.ipc, "running", lambda: False)
    monkeypatch.setattr(cli, "_launch", lambda: pytest.fail("unexpected launch"))
    assert cli.execute(cli.parse(["list"])) == {"ok": True, "windows": [], "running": False}
    assert cli.execute(cli.parse(["close", "A.md"]))["action"] == "already_closed"


@pytest.mark.parametrize("request_data", [
    None, [], {"command": []}, {"command": "list", "extra": 1},
    {"command": "close", "name": ["A.md"]}, {"command": "open", "name": "C:a.md"},
])
def test_pipe_revalidates_schema(request_data):
    assert dispatch(None, request_data)["error"] == "INVALID_ARGUMENT"


def test_dispatch_guards_source_and_reports_actual_window_state(tmp_path):
    notes = tmp_path / "notes"
    notes.mkdir()
    manager = WindowCoordinator(ConfigStore(tmp_path / "config.json", notes))
    bridge = SimpleNamespace(get_always_on_top=lambda: {"enabled": True})
    window = Mock()
    session = WindowSession("old", "note", window, bridge, "Old.md", loading=True)
    manager.register(session, refresh_titles=False)
    assert dispatch(manager, {"command": "list"})["error"] == "WINDOW_BUSY"
    manager.mark_ready("old")
    assert dispatch(manager, {"command": "list"})["windows"] == [
        {"name": "Old.md", "alwaysOnTop": True},
    ]
    request = cli.parse(["switch", "--to", "新 周.md", "--from", "old.md"])
    assert dispatch(manager, request)["error"] == "NOTE_NOT_FOUND"
    window.evaluate_js.assert_not_called()
    (notes / "新 周.md").write_text("# New", encoding="utf-8")
    window.evaluate_js.side_effect = lambda script, callback: callback("SAVE_CONFLICT")
    assert dispatch(manager, request)["error"] == "SAVE_CONFLICT"
    assert manager.note_window("old.md") is session
    assert manager.note_window("新 周.md") is None
    assert dispatch(manager, cli.parse(["close", "Old.md"]))["error"] == "SAVE_CONFLICT"
    window.destroy.assert_not_called()


def test_timeout_does_not_repeat_a_command(monkeypatch):
    monkeypatch.setattr(cli.ipc, "running", lambda: True)
    connect = Mock(return_value=nullcontext())
    monkeypatch.setattr(cli.ipc, "connect", connect)
    monkeypatch.setattr(cli.ipc, "exchange", Mock(side_effect=TimeoutError))
    assert cli.execute(cli.parse(["close", "A.md"]))["error"] == "TIMEOUT"
    connect.assert_called_once()


def test_distinct_windows_names_never_close_or_replace_each_other(tmp_path):
    notes = tmp_path / "notes"
    notes.mkdir()
    manager = WindowCoordinator(ConfigStore(tmp_path / "config.json", notes))
    window = Mock()
    manager.register(WindowSession("note", "note", window, Mock(), "Straße.md"), refresh_titles=False)
    (notes / "Next.md").write_text("new", encoding="utf-8")
    for args in (["close", "Strasse.md"], ["switch", "--from", "Strasse.md", "--to", "Next.md"]):
        assert dispatch(manager, cli.parse(args))["error"] == "WINDOW_BUSY"
    window.evaluate_js.assert_not_called()
    window.destroy.assert_not_called()
