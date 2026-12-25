# Bitty Note window commands

Use the installed `%LOCALAPPDATA%\BittyNote\current\bitty-note-cli.exe`, the Store alias `bitty-note-cli.exe`, or the executable next to the portable app under `current`. For development, invoke `python -m desktop_notes.cli` in the project environment. Use a full executable path when several installations exist. Commands address the running instance in the current Windows session.

```powershell
$cli = "$env:LOCALAPPDATA\BittyNote\current\bitty-note-cli.exe"
& $cli list
& $cli open "Old.md"
& $cli switch --from "Old.md" --to "New.md"
& $cli close "New.md"
```

Supply direct, active Markdown filenames only. No paths, archived notes, creation or force-close options. File contents remain in the configured notes directory. A single JSON object on stdout and exit code zero confirm success.

- `list` returns `running` and `windows` with `name` and `alwaysOnTop`. This excludes Home. When stopped, the list is empty.
- `open` starts the app when necessary. It reports `opened` after the editor is ready or `focused` when requesting focus for an existing window.
- `switch` returns `switched` after saving and loading the destination in place. It uses the destination's background. An absent source acts like `open`. An existing target returns `focused` and keeps the old window. A cold start follows normal note restoration first.
- `close` returns `closed` after the native window closes or `already_closed` without starting the app. Closing the last window follows normal exit and restoration rules.

Failures return a nonzero exit code and `{"ok":false,"error":"..."}`. Check arguments for `INVALID_ARGUMENT`, `NOTE_NOT_FOUND` or `NOTE_UNREADABLE`. On `SAVE_FAILED` or `SAVE_CONFLICT`, resolve the issue in the editor. Wait for current interaction to finish on `WINDOW_BUSY`. Check installation and version on `APP_UNAVAILABLE`. A `TIMEOUT` is inconclusive. Query the windows again before deciding whether to retry.

The app accepts only these four operations via a local Windows named pipe restricted to the current user. Requests from other local processes running as that user do not require separate confirmation. Grant desktop access only to software you trust.
