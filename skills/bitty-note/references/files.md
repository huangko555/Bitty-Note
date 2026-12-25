# File details

## Formatting

Match the surrounding style. Use `#` for sections, a blank line between blocks and one source line per paragraph. Use `-` or `1.` for lists and indent children. Keep unsupported Markdown intact.

- `**bold**`, `*italic*`, `~~deleted~~`, `==green==`, `=={blue}text==` (also red, yellow, green).
- `<!-- bitty-folded -->` follows a heading, list or checkbox marker and folds its children. `<!-- bitty-empty-line -->` preserves an empty paragraph. Ignore these markers when matching text.
- A plain date stays literal. A date chip uses `@YYYY-MM-DD`, with a space before any following digits.

## Background

Only change metadata on request. The first line and closing line must each be exactly `---`. Without a closing delimiter, treat the text as body. Preserve unknown fields, comments, quoting, spacing and the gap before the body.

Set only the top-level `bitty-background` field to `sand`, `peach`, `rose`, `lavender`, `sky`, `mint` or `gray`. For `default`, remove the field unless it has a comment, in which case keep it with value `default`. Remove empty delimiters only if nothing else remains. Leave the body untouched.

## Archive and restore

Move the file between the active folder and its direct `Archive\` subfolder. Reject linked directories. Preserve file bytes. Never overwrite a name, including case-only matches. On collision, append ` (2)`, ` (3)`, etc. before `.md` and report the actual name.
