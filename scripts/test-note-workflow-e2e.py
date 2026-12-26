"""Run the actual Python bridge, WebView2 UI and filesystem against disposable notes."""

from __future__ import annotations

import json
import os
import threading
import time
import traceback

import webview

from desktop_notes import main as app
from desktop_notes.cli import execute
from desktop_notes.config import system_language
from desktop_notes.platform_windows import is_window_topmost, set_window_topmost
from desktop_notes.window_coordinator import WindowCoordinator
from native_fixture import prepare_profile


def wait_for(read, label, timeout=10):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = read()
        if value:
            return value
        time.sleep(0.05)
    raise AssertionError(f"Timed out: {label}")


def click(window, selector):
    query = f"document.querySelector({json.dumps(selector)})"
    wait_for(lambda: window.evaluate_js(f"Boolean({query})"), selector)
    window.evaluate_js(f"(() => {{ {query}.click(); return true; }})()")


def menu_action(window, action):
    click(window, "#note-menu-button")
    click(window, f'.note-window-menu [data-action="{action}"]')


def main():
    store = prepare_profile("en")
    profile = store.path.parent.parent
    notes = store.default_save_dir
    assert app.local_config_path() == store.path and app._instance_suffix()
    original = notes / "Last week.md"
    copy = notes / "Next week.md"
    header = "---\r\nproject: 'Side notes' # keep\r\nbitty-background: mint\r\n---\r\n\r\n"
    original.write_bytes((header + "1. [ ] Read @2028-02-29\r\n2. [x] Plan @2026-12-12\r\n").encode("utf-8-sig"))
    (notes / "Other.md").write_text("Independent note", encoding="utf-8")

    runtime = {}
    original_start = webview.start
    original_coordinator = WindowCoordinator.__init__
    success = False

    def capture(self, *args, **kwargs):
        original_coordinator(self, *args, **kwargs)
        runtime["coordinator"] = self

    def test():
        nonlocal success
        coordinator = runtime["coordinator"]

        def session(name):
            return next((s for s in list(coordinator._sessions.values())
                         if s.note_name == name and s.bridge._window_ready), None)

        def title_is(window, name):
            return window.evaluate_js('document.querySelector(".window-title-text")?.textContent') == name

        try:
            home = wait_for(lambda: session(None), "home ready", 30).window
            click(home, '[data-name="Last week.md"] .note-open')
            note = wait_for(lambda: session(original.name), "first note ready", 25)
            window = note.window
            wait_for(lambda: window.native.Visible, "window visible")
            before = window.native.Handle.ToInt64(), window.x, window.y, window.width, window.height
            click(window, "#window-pin-button")
            def pin_matches(enabled):
                pressed = window.evaluate_js('document.querySelector("#window-pin-button").ariaPressed')
                return pressed == str(enabled).lower() and is_window_topmost(window) == enabled

            wait_for(lambda: pin_matches(True), "pin reflected in both the title bar and the native window")
            initial_bytes = original.read_bytes()
            original.write_bytes(initial_bytes.replace(b"Read @", b"Updated @"))
            wait_for(lambda: window.evaluate_js('document.querySelector(".ProseMirror").textContent.includes("Updated")'),
                     "external edit without focusing the note")
            original.write_bytes(initial_bytes)
            wait_for(lambda: window.evaluate_js('document.querySelector(".ProseMirror").textContent.includes("Read")'),
                     "second external edit")
            assert pin_matches(True)
            click(window, '.date-chip[datetime="2028-02-29"]')
            click(window, '.date-picker [data-day="2028-02-28"]')
            # Deliberately use Save as before waiting for the autosave debounce.
            click(window, '.ProseMirror input[type="checkbox"]')
            menu_action(window, "save-as")
            selected = window.evaluate_js("""(() => {
                const field = document.querySelector('#note-name-input');
                const selected = field.value.substring(field.selectionStart, field.selectionEnd);
                field.value = "Next week";
                field.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
                return selected;
            })()""")
            assert selected == "Last week", selected
            wait_for(lambda: title_is(window, copy.name), "save as")
            assert note.bridge.initial_note == copy.name and len(coordinator._sessions) == 2
            after = window.native.Handle.ToInt64(), window.x, window.y, window.width, window.height
            assert before == after, (before, after)
            assert is_window_topmost(window)
            data = original.read_bytes()
            assert data == copy.read_bytes() and data.startswith(header.encode("utf-8-sig")), data
            assert b"1. [x] Read @2028-02-28\r\n2. [x] Plan @2026-12-12" in data, data
            assert window.evaluate_js("""Array.from(document.querySelectorAll('.date-chip[data-date-state="done"]'),
                chip => chip.dateTime).join(",")""") == "2028-02-28,2026-12-12"
            print("PASS rescheduled dates and checked states survived save as without shifting dates", flush=True)
            print("PASS original saved, copy byte-identical, window handle/bounds/pin preserved", flush=True)
            assert pin_matches(True)
            # Submit through the real pipe before the debounce can save the edit.
            trial = notes / "本周 01.md"
            trial.write_text("---\nbitty-background: sky\n---\n# 本周\n", encoding="utf-8")
            window.evaluate_js("window.desktopNotesBeginRename()")
            wait_for(lambda: window.evaluate_js("!!document.querySelector('.title-rename-input')"), "rename draft")
            assert execute({"command": "close", "name": copy.name})["error"] == "WINDOW_BUSY"
            assert execute({"command": "switch", "from": copy.name, "to": trial.name})["error"] == "WINDOW_BUSY"
            window.evaluate_js("""document.querySelector('.title-rename-input').dispatchEvent(
                new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))""")
            click(window, '.ProseMirror input[type="checkbox"]')
            result = execute({"command": "switch", "from": copy.name, "to": trial.name})
            assert result.get("action") == "switched", result
            assert title_is(window, trial.name) and is_window_topmost(window)
            assert before == (window.native.Handle.ToInt64(), window.x, window.y, window.width, window.height)
            assert b"1. [ ] Read" in copy.read_bytes() and original.read_bytes() == data
            assert window.evaluate_js('document.querySelector(".app-shell").dataset.noteBackground') == "sky"
            status = execute({"command": "list"})
            assert status["windows"] == [{"name": trial.name, "alwaysOnTop": True}], status
            assert execute({"command": "switch", "from": trial.name, "to": copy.name})["ok"]
            assert title_is(window, copy.name)
            print("PASS CLI switch flushed draft and preserved native handle, position, size and pin", flush=True)
            click(window, "#window-pin-button")
            wait_for(lambda: pin_matches(False), "unpin after saving as a new note")
            print("PASS unpin cleared both the title toggle and the native topmost flag", flush=True)

            # A window manager can change topmost without sending a focus event.
            set_window_topmost(window, True)
            wait_for(lambda: is_window_topmost(window), "external pin")
            click(window, "#window-pin-button")
            wait_for(lambda: pin_matches(False), "toggle after an external pin")
            print("PASS the pin button toggles the actual Windows state without refocusing", flush=True)

            click(window, "#note-menu-button")
            click(window, '.note-window-menu-note-item[data-note-name="Other.md"]')
            wait_for(lambda: title_is(window, "Other.md"), "same-window switch")
            assert session("Other.md") is note and len(coordinator._sessions) == 2
            click(window, "#note-menu-button")
            click(window, '.quick-note-separate[data-note-name="Last week.md"]')
            other = wait_for(lambda: session("Last week.md"), "separate note")
            assert other is not note
            click(window, "#note-menu-button")
            click(window, '.note-window-menu-note-item[data-note-name="Last week.md"]')
            wait_for(lambda: not window.evaluate_js('document.querySelector("#app").inert'), "switch finished")
            assert session("Other.md") is note and session("Last week.md") is other
            assert len(coordinator._sessions) == 3
            print("PASS same-window switch, separate window, existing owner retained", flush=True)

            click(window, "#note-menu-button")
            assert window.evaluate_js("""Array.from(
                document.querySelectorAll(".note-window-menu-actions > button"),
                button => button.dataset.action).join(",")""") == "rename,save-as,copy-path"
            click(window, "#note-menu-button")
            click(window, "#window-close-button")
            wait_for(lambda: note.session_id not in coordinator._sessions, "note closed")
            assert original.read_bytes() == data and (notes / "Other.md").is_file()
            assert not (store.path.parent / "history.sqlite3").exists()
            archive_button = 'article[data-name="Other.md"] .archive-button'
            click(home, archive_button)
            click(home, archive_button)
            wait_for(lambda: (notes / "Archive" / "Other.md").is_file(), "archive from home")
            click(home, ".toast.actionable button")
            wait_for(lambda: (notes / "Other.md").is_file(), "undo archive")
            click(home, ".create-button")
            home.evaluate_js("""(() => {
                document.querySelector("#note-name-input").value = "Blank";
                document.querySelector("#dialog-confirm").click();
            })()""")
            blank = wait_for(lambda: session("Blank.md"), "new note")
            wait_for(lambda: blank.window.evaluate_js(
                'document.hasFocus() && document.activeElement.matches(".ProseMirror")'), "immediate editing focus")
            blank.window.evaluate_js('document.execCommand("insertText", false, "Typed immediately")')
            blank.window.evaluate_js("window.desktopNotesRequestClose()")
            wait_for(lambda: blank.session_id not in coordinator._sessions, "new note closed")
            assert (notes / "Blank.md").read_text(encoding="utf-8").strip() == "Typed immediately"
            print("PASS archive, undo, creation focus and immediate close with a dirty draft", flush=True)

            files_before = set(notes.glob("*.md"))
            menu_action(other.window, "create-note")
            new_files = wait_for(lambda: set(notes.glob("*.md")) - files_before, "quick create")
            assert len(new_files) == 1 and len(files_before) + 1 == len(list(notes.glob("*.md")))
            quick = wait_for(lambda: session(next(iter(new_files)).name), "quick note ready")
            wait_for(lambda: quick.window.evaluate_js(
                'document.hasFocus() && document.activeElement.matches(".ProseMirror")'), "quick note focus")
            menu_action(quick.window, "rename")
            quick.window.evaluate_js("""(() => {
                const field = document.querySelector(".title-rename-input");
                field.value = "Renamed";
                field.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
            })()""")
            wait_for(lambda: title_is(quick.window, "Renamed.md"), "quick title rename")
            assert session("Renamed.md") is quick and (notes / "Renamed.md").exists()
            assert not next(iter(new_files)).exists()
            click(quick.window, "#window-close-button")
            wait_for(lambda: quick.session_id not in coordinator._sessions, "close quick note")
            assert files_before | {notes / "Renamed.md"} == set(notes.glob("*.md"))
            print("PASS quick create, focus, inline rename and title-bar close", flush=True)
            click(home, '[data-action="settings"]')
            wait_for(lambda: home.evaluate_js('document.querySelector("#language-select")?.value') == "en",
                     "saved language loaded")
            for preference, language in [("zh-CN", "zh-CN"), ("en", "en"), ("system", system_language())]:
                home.evaluate_js(f"""(() => {{
                    const select = document.querySelector("#language-select");
                    select.value = {json.dumps(preference)};
                    select.dispatchEvent(new Event("change", {{ bubbles: true }}));
                }})()""")
                wait_for(lambda: home.evaluate_js(
                    'document.querySelector("#language-select:enabled")?.value') == preference
                    and home.evaluate_js('document.documentElement.lang') == language
                    and other.window.evaluate_js('document.documentElement.lang') == language,
                    f"language change {preference} across windows")
                label = other.window.evaluate_js('document.querySelector("#note-menu-button").title')
                assert label == ("更多便签操作" if language == "zh-CN" else "More note actions"), label
                assert json.loads(store.path.read_text(encoding="utf-8"))["language"] == preference
                assert title_is(other.window, original.name) and original.read_bytes() == data
            print("PASS language preference saved and applied to open notes without altering files", flush=True)
            click(home, '[data-action="agent-setup"]')
            assert not (notes / "AGENTS.md").exists()
            click(home, '[data-action="agent-instructions"]')
            instructions = wait_for(lambda: session("AGENTS.md"), "open user-owned instructions")
            assert (notes / "AGENTS.md").read_text(encoding="utf-8").startswith("# ")
            click(instructions.window, "#window-close-button")
            wait_for(lambda: instructions.session_id not in coordinator._sessions, "instructions closed")
            click(home, ".agent-panel .modal-actions button")
            print("PASS optional instructions created and opened inside the isolated notes folder", flush=True)
            # An external writer and a local edit disagree. No window command
            # may discard either version or dismiss the editor's conflict UI.
            original.write_bytes(b"# Edited externally\n")
            click(other.window, '.ProseMirror input[type="checkbox"]')
            command = {"command": "switch", "from": original.name, "to": trial.name}
            assert execute(command)["error"] == "SAVE_CONFLICT"
            assert execute({"command": "close", "name": original.name})["error"] == "SAVE_CONFLICT"
            assert session(original.name) is other and title_is(other.window, original.name)
            assert original.read_bytes() == b"# Edited externally\n"
            assert other.window.evaluate_js("!!document.querySelector('.modal-backdrop')")
            print("PASS switch and close preserved both sides of a conflicting edit", flush=True)
            success = True
        except BaseException:
            traceback.print_exc()
            for item in list(coordinator._sessions.values()):
                try:
                    print(item.note_name, item.window.evaluate_js("""({
                        text: document.body.innerText.slice(0, 300),
                        active: document.activeElement.className, focused: document.hasFocus(),
                        root: document.documentElement.className, visible: document.visibilityState
                    })"""), flush=True)
                except Exception:
                    pass
        finally:
            for item in list(coordinator._sessions.values()):
                item.bridge.allow_close = True
                item.window.destroy()

    def timeout():
        print(f"Native test timed out. See {profile}", flush=True)
        os._exit(2)

    watchdog = threading.Timer(100, timeout)
    watchdog.daemon = True
    watchdog.start()
    print(f"Temporary test profile: {profile}", flush=True)
    WindowCoordinator.__init__ = capture
    app.is_store_package = lambda: True  # No installer or update checks.
    app.documents_directory = lambda: profile
    webview.start = lambda **options: original_start(test, storage_path=str(profile / "webview"), **options)
    app.main()
    watchdog.cancel()
    raise SystemExit(0 if success else 1)


if __name__ == "__main__":
    main()
