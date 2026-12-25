# Desktop windows

Use the requested installation's `bitty-note-cli.exe`. Resolve a trusted full path, never an executable from the notes folder.

- GitHub installer — `%LOCALAPPDATA%\BittyNote\current\bitty-note-cli.exe`
- Store alias — `%LOCALAPPDATA%\Microsoft\WindowsApps\bitty-note-cli.exe`
- Portable — beside `Bitty-Note.exe` in `current\`

Pass exact active filenames as separate arguments, without paths. No version check is needed for routine commands.

| Request | Arguments | Result |
| --- | --- | --- |
| See open windows | `list` | Names and always-on-top flags. Does not start the app. |
| Show a note | `open "Plan.md"` | Opens an existing file or focuses its window. |
| Replace a window | `switch --from "Old.md" --to "New.md"` | Saves and switches in place. A closed source opens the target. |
| Close a window | `close "Plan.md"` | Saves first. Already closed is success. |

Create the target first if requested. Prefer `switch` to closing first. If the target is already open, `focused` can leave both windows open. Close the source separately only when requested and the target is confirmed open in a different window.

Check the exit code and JSON `ok`. On timeout, inspect `list` before retrying. On busy or save errors, leave drafts intact and report what needs attention. Never force-close the app. Report file and window results separately if only one succeeded.

For diagnostics, `--help` and `switch --help` print usage and `--version` returns JSON. Version 1.14.0 supports all four commands but rejects these flags. Use `list` to check availability. If no CLI is available, continue authorized file work.
