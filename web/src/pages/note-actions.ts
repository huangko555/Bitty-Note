import type { DesktopApi } from "../api";
import type { createDialogs } from "../components/dialog";
import { errorMessage, showToast } from "../components/toast";
import { t } from "../i18n";
import type { NoteSession, SaveIssue } from "../note-session";
import type { OpenedNote } from "../types";

type Dependencies = ReturnType<typeof createDialogs> & {
  api: DesktopApi;
  session: NoteSession;
  save: (force?: boolean) => Promise<boolean>;
  show: (note: OpenedNote, focus?: boolean) => Promise<void>;
  rememberPosition: () => Promise<void>;
  sync: () => void;
};

export function noteActions({
  api, session, save, show, rememberPosition, sync, modal, showNoteNameDialog,
}: Dependencies) {
  let busy = false;
  let issue: SaveIssue | null = null;

  async function transition(run: (note: OpenedNote) => Promise<void>, recovery = false) {
    if (busy || !session.note) return;
    busy = true;
    sync();
    try {
      if (!recovery && !(await save())) return;
      await rememberPosition();
      if (session.note) await run(session.note);
    } finally {
      busy = false;
      sync();
    }
  }

  async function switchTo(name: string) {
    let result = "SAVE_FAILED";
    await transition(async (note) => {
      const next = await api.switchNote(note.name, name);
      if (next) await show(next, false);
      result = next ? "switched" : "focused";
    });
    return result;
  }

  function saveAs(recovery = false) {
    const original = session.note;
    if (!original) return;
    showNoteNameDialog({
      title: t(recovery ? "keepDraft" : "saveAs"),
      defaultName: original.name.replace(/\.md$/i, ""),
      confirmLabel: t("saveAsConfirm"),
      onCancel: recovery ? reopenIssue : undefined,
      run: async (name) => transition(async (note) => {
        const next = recovery
          ? await api.saveDraftCopy(note, name, session.content)
          : await api.saveAsNote(note.name, name, note.revision);
        if (!next) {
          if (recovery) reopenIssue();
          return;
        }
        await show(next, true);
        issue = null;
      }, recovery),
    });
  }

  function reopenIssue() {
    if (issue && session.locked) showIssue(issue);
  }

  function showIssue(current: SaveIssue): void {
    issue = current;
    const copy = {
      label: t("copyCurrent"), keepOpen: true,
      run: async () => {
        await navigator.clipboard.writeText(session.content);
        showToast(t("copied"));
      },
    };
    const keep = { label: t("saveAs"), run: () => saveAs(true) };
    if (current.kind === "conflict") {
      const { result } = current;
      modal({
        title: t("conflictTitle"), message: t("conflictMessage"),
        actions: [
          { label: t("keepBoth"), kind: "primary", run: keep.run },
          copy,
          {
            label: t("reloadExternal"),
            run: async () => {
              if (session.note) await show(await api.openNote(session.note.name), false);
            },
          },
          {
            label: t("overwriteExternal"), kind: "danger",
            run: async () => {
              if (!result.revision) throw new Error(t("saveFailed"));
              session.resume(result.revision);
              await save(true);
            },
          },
        ],
      });
    } else if (current.kind === "missing") {
      modal({
        title: t("missingTitle"), message: t("missingMessage"),
        actions: [
          {
            label: t("recreate"), kind: "primary",
            run: async () => {
              const recreated = await session.recreate((note, content) => api.recreateNote(note, content));
              if (recreated && await save()) await show({ ...recreated, content: session.content }, false);
            },
          },
          keep, copy,
          {
            label: t("returnHome"),
            run: () => modal({
              title: t("discardTitle"), message: t("discardMessage"),
              actions: [
                { label: t("cancel"), run: reopenIssue },
                { label: t("discard"), kind: "danger", run: async () => {
                  await api.showMainWindow();
                  await api.closeWindow();
                  session.load(null);
                } },
              ],
            }),
          },
        ],
      });
    } else {
      modal({
        title: t("saveFailed"), message: `${errorMessage(current.error)} ${t("contentKept")}`,
        actions: [
          copy, keep,
          { label: t("retrySave"), kind: "primary", run: async () => {
            session.resume();
            await save();
          } },
        ],
      });
    }
  }

  return {
    switchTo, saveAs, showIssue, reopenIssue,
    get busy() { return busy; },
    get saveError() { return issue?.kind === "conflict" ? "SAVE_CONFLICT" : "SAVE_FAILED"; },
  };
}

export function readOnlyBody(note: OpenedNote): HTMLElement {
  const body = document.createElement("pre");
  body.className = "read-only-body";
  body.setAttribute("aria-label", t("readOnly"));
  body.tabIndex = 0;
  body.textContent = note.content || t("emptyNote");
  return body;
}
