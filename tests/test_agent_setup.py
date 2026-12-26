from desktop_notes import agent_setup, i18n
from desktop_notes.bridge import DesktopBridge
from desktop_notes.config import ConfigStore
from desktop_notes.repository import NotesRepository


def test_templates_only_cover_note_handling(monkeypatch):
    for language, heading, example in [
        ("zh-CN", "# 便签约定", "保留原来的分组和勾选状态"),
        ("en", "# Note preferences", "Keep its sections and checkmarks"),
    ]:
        monkeypatch.setattr(i18n, "_language", language)
        template = agent_setup.instructions().decode("utf-8")
        assert template.startswith(heading)
        assert example in template and "@YYYY-MM-DD" in template
        assert "维护" not in template and "myself" not in template
        assert template.count("\n- ") == 3


def test_agent_instructions_are_opt_in_and_never_overwritten(tmp_path):
    repo = NotesRepository(tmp_path)
    path = tmp_path / "AGENTS.md"
    assert not path.exists()
    assert repo.ensure_agent_instructions(agent_setup.instructions()) == path.name
    assert path.read_bytes() == agent_setup.instructions()
    path.write_bytes(b"My preferences\r\n")
    repo.ensure_agent_instructions(agent_setup.instructions())
    assert path.read_bytes() == b"My preferences\r\n"
    assert list(tmp_path.iterdir()) == [path]


def test_local_install_is_complete_and_keeps_customizations(tmp_path):
    assert agent_setup.install_skill(tmp_path) == "installed"
    target = tmp_path / ".agents/skills/bitty-note"
    for file in agent_setup.bundled_skill().rglob("*"):
        if file.is_file():
            assert (target / file.relative_to(agent_setup.bundled_skill())).read_bytes() == file.read_bytes()
    assert agent_setup.install_skill(tmp_path) == "installed"
    skill = target / "SKILL.md"
    skill.write_bytes(b"custom")
    assert agent_setup.install_skill(tmp_path) == "existing"
    assert skill.read_bytes() == b"custom"


def test_skip_duplicate_codex_install(tmp_path):
    (tmp_path / ".codex/skills/bitty-note").mkdir(parents=True)
    assert agent_setup.install_skill(tmp_path) == "existing"
    assert not (tmp_path / ".agents").exists()


def test_idle_refresh_skips_unchanged_bodies_and_retries_unacknowledged_edits(tmp_path, monkeypatch):
    root = tmp_path / "notes"
    bridge = DesktopBridge(ConfigStore(tmp_path / "config.json", root))
    path = root / "work.md"
    path.write_bytes(b"original")
    revision = bridge.open_note(path.name)["revision"]
    assert bridge.changed_note(path.name, revision) is None
    with monkeypatch.context() as patch:
        patch.setattr(bridge._repository, "open_note", lambda name: (_ for _ in ()).throw(AssertionError()))
        assert bridge.changed_note(path.name, revision) is None
    path.unlink()
    assert bridge.changed_note(path.name, revision) is None
    path.write_bytes(b"new")
    updated = bridge.changed_note(path.name, revision)
    assert updated["content"] == "new"
    assert bridge.changed_note(path.name, revision) == updated
    assert bridge.changed_note(path.name, updated["revision"]) is None
