# Bitty Note

Keep a checklist in the corner of your Windows desktop and tick things off as you go. Bitty Note saves each note automatically as a local Markdown file. No account required. You can also let your favorite AI assistant update the same files.

**[Download latest][setup]** · [Portable ZIP][portable] · [Changelog](./CHANGELOG.md) · [简体中文](./README.md)

For **Windows x64**. The installer supports in-app updates. To run without installing, extract the entire portable ZIP and open `Bitty Note.exe`.

<p align="center">
  <img src="./assets/readme/hero-en.png" width="704" alt="Home, a weekly checklist with due dates, and a weekend trip note with the meeting time highlighted.">
</p>

## Start with one note

Click **+** at the bottom right of Home. Double-click the title to rename your note. Write a few lines or choose **Checklist** on the bottom toolbar to start a to-do list.

Hover over the title bar to reveal the pin and menu on the left and the minimize and close buttons on the right. Clicking **×** saves your changes and closes the window. The note stays in Home.

- **Keep it in sight.** Choose **Keep window on top** to see a note while using other apps. To move it to the top of Home, right-click its card and choose **Pin**.
- **Organize your thoughts.** Add headings, bold a phrase or highlight a passage. Drag the handle beside a line to move a block or change its nesting level. Collapse headings and lists, and check off subtasks individually.
- **Pick up where you left off.** Bitty Note remembers window sizes and positions. To open it when you sign in to Windows, enable startup in **Settings** on Home.

**Shortcuts**　`Ctrl+N` New note · `F2` Rename · `Ctrl+W` Close current window

<details>
<summary><strong>Change colors, highlight text and customize the editor</strong></summary>

Right-click the title bar to change the background. To highlight a passage, select the text and click the arrow beside the highlighter to pick a color.

<p align="center">
  <img src="./assets/readme/appearance-en.png" width="704" alt="Four highlight colors, the note appearance panel, and a reading list in dark mode.">
</p>

Choose **Note appearance** at the right end of the bottom toolbar to adjust the font, text size, heading and list colors, or hide heading dividers. Open **Settings** on Home to switch themes, change the language or use a compact list.

</details>

## Add dates and switch notes

<p align="center">
  <img src="./assets/readme/editing-en.png" width="704" alt="Task dates in dark mode, the calendar, and the title bar menu with Save as new note and Quick open.">
</p>

- **Add a date.** Click the calendar or type `@YYYY-MM-DD`. An orange clock marks today. Overdue dates turn red and completed tasks show gray dates. Dates are visual cues inside notes, with no pop-up alerts.
- **Switch notes or view them side by side.** Click **···** on the left of the title bar. Choose a name under **Quick open** to reuse the window, keeping its size, position and always-on-top setting. To open a separate window, hover over the name and click the arrow on the right.
- **Reuse a checklist.** Choose **Save as new note** to switch to a fresh copy and keep the original. To make a copy without switching, right-click the card in Home and choose **Make a copy**.

## Ask your AI assistant to update a note

Say you’ve just planned a weekend trip with your assistant. Right-click the title bar of “Weekend trip” and choose **Copy file path**. Give an assistant that can read and write local files the path and a request like this.

> Add the meeting time and place we just agreed on. Keep my packing list intact.

You and your assistant share one Markdown file. When your assistant or another editor saves a change, the note refreshes when it’s idle. In rich text mode, Bitty Note briefly highlights new and edited text.

To set preferences or find notes across projects, open **Settings** on Home and click **Set up** under **Use notes with AI**.

<p align="center">
  <img src="./assets/readme/assistant-en.png" width="704" alt="AI setup, example preferences in AGENTS.md, and the robot icon next to AGENTS in the compact Home list.">
</p>

<details>
<summary><strong>Tell your assistant how you like your notes organized</strong></summary>

Click **Edit AGENTS.md** to write your preferences. Bitty Note preserves any existing file. Look for the robot icon in Home and Quick open to find it again.

Click **Folder** to locate your notes. Once you trust the contents, open that folder as a project in an assistant that supports `AGENTS.md`. It can read your preferences directly, without a Skill.

</details>

<details>
<summary><strong>Find details and update tasks with Codex or another assistant</strong></summary>

Click **Install for Codex** and start a new conversation to use the [Bitty Note Skill](./skills/bitty-note). Existing installations are preserved. To update or use another compatible assistant, choose **More options** → **Copy prompt** and send the prompt to your assistant.

> $bitty-note What was the name of that secondhand bookshop I wrote about on my last trip to the coast?

> $bitty-note Add unfinished tasks from last week to this week’s list. Skip duplicates. Switch last week’s window to this week’s note.

The Skill finds your notes folder and reads your `AGENTS.md` preferences if present. Edits leave desktop windows alone unless you ask to switch notes. Before switching, Bitty Note saves pending changes and stops if it finds a conflict.

</details>

Bitty Note doesn’t upload your notes. Your assistant’s permissions and privacy policy determine which files it can access and what it may send to its provider.

## Where are my files?

By default, notes live in the `Bitty-Note` folder under Windows Documents. Each note is a separate `.md` file named after its title.

To edit the file directly, right-click a card in Home and choose **Open in editor**. To see the whole folder, go to **Settings** → **Markdown storage folder** and click **Open**.

- **Archive.** Archiving moves a note into the `Archive` subfolder. Restore it from the archive page at any time. Bitty Note asks before moving a file to the Recycle Bin.
- **Move.** Choose **Settings** → **Move notes…** and confirm the new folder to move your notes and archives together.
- **Back up and sync.** Track the folder with Git for version history, or move it to a local folder managed by a sync service to use it on several computers. Include `Archive` in backups and check sharing permissions.

Bitty Note has no built-in sync. With Git, you handle commits, pushes and conflicts. Let syncing finish before switching computers and avoid editing the same note on two devices at once.

## Learn more

[Markdown format](./docs/markdown-format.md) · [Window commands](./docs/window-commands.md) · [Privacy](./PRIVACY.md) · [Code signing](./CODE_SIGNING_POLICY.md) · [Third-party notices](./THIRD_PARTY_NOTICES.md) · [MIT license](./LICENSE)

[setup]: https://github.com/huangko555/Bitty-Note/releases/download/v1.15.0/BittyNote-1.15.0-win-Setup.exe
[portable]: https://github.com/huangko555/Bitty-Note/releases/latest/download/BittyNote-win-Portable.zip
