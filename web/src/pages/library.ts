import type { NoteSummary } from "../types";
import { renderCards } from "./note-list";
import { readOnlyBody } from "./note-actions";
import type { createDialogs } from "../components/dialog";
import { escapeHtml, icon } from "../components/icons";
import { showError, showToast } from "../components/toast";
import curvedArrowUrl from "../assets/empty-create-arrow.png";
import { t } from "../i18n";
import type { NoteSession } from "../note-session";
import { openContextMenu } from "../components/context-menu";
import { noteBackground, labelControls, type PageTools } from "./common";

type LibraryOptions = PageTools & {
  initialNotes: NoteSummary[];
  windowRole: "main" | "note";
  noteSession: NoteSession;
  showNoteNameDialog: ReturnType<typeof createDialogs>["showNoteNameDialog"];
  saveNow: () => Promise<boolean>;
  updateNeedsAttention: () => boolean;
  renderSettings: () => Promise<void>;
};

export function createLibrary({
  api, config, modal, showNoteNameDialog, noteSession, windowRole, initialNotes: notes, pageShell,
  attachOverlayScrollbar, reportCurrentUpdateReadiness, saveNow, updateNeedsAttention, renderSettings,
}: LibraryOptions) {
  let resetConfirmation: (() => void) | null = null;
  let homeOffset = 0;
  let creatingNote = false;
  let pageGeneration = 0;
  let notesRefreshGeneration = 0;
  let refreshingHome = false;
  let noteContextMenuCleanup: (() => void) | null = null;

  function leavePage(): void {
    pageGeneration += 1;
    const previousHome = document.querySelector(".home-page");
    if (previousHome) homeOffset = previousHome.scrollTop;
    resetConfirmation?.();
    resetConfirmation = null;
    noteContextMenuCleanup?.();
  }

  async function refreshNotes(): Promise<boolean> {
    const request = ++notesRefreshGeneration;
    const refreshed = await api.listNotes();
    if (request !== notesRefreshGeneration) return false;
    notes = refreshed;
    return true;
  }

  function noteListSignature(items: NoteSummary[]): string {
    return JSON.stringify(items.map((note) => [
      note.name,
      note.preview,
      note.modified_ms,
      note.pinned,
      noteBackground(note.background),
    ]));
  }

  function isNotePinned(name: string): boolean {
    const listedNote = notes.find((note) => note.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (listedNote?.pinned !== undefined) return listedNote.pinned;
    return (config.pinned_notes ?? []).some(
      (pinnedName) => pinnedName.toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
  }

  async function refreshHomeOnFocus(explicit = false): Promise<void> {
    if (refreshingHome && !explicit) return;
    const home = document.querySelector(".home-page");
    const page = pageGeneration;
    const previous = noteListSignature(notes);
    refreshingHome = true;
    try {
      if (!(await refreshNotes())) return;
      if (page !== pageGeneration || !home?.isConnected) return;
      if (noteListSignature(notes) === previous) return;
      await renderHome(false);
    } catch (error) {
      showError(error);
    } finally {
      refreshingHome = false;
    }
  }

  async function renderHome(refresh = true): Promise<void> {
    const page = ++pageGeneration;
    const previousHome = document.querySelector<HTMLElement>(".home-page");
    noteSession.load(null);
    reportCurrentUpdateReadiness();
    if (refresh) {
      try {
        if (!(await refreshNotes())) return;
      } catch (error) {
        showError(error);
      }
    }
    if (page !== pageGeneration) return;
    const scrollTop = previousHome?.scrollTop ?? homeOffset;
    const shell = pageShell("", null);
    const main = document.createElement("main");
    main.className = "home-page";
    main.innerHTML = `
      <div class="home-heading">
        <h1 class="home-title">${t("homeTitle")}</h1>
        <div class="home-actions">
          <button class="icon-button" data-action="show-archive" aria-label="${t("archive")}">${icon("archive")}</button>
          <button class="icon-button update-indicator ${updateNeedsAttention() ? "has-update" : ""}" data-action="settings" aria-label="${t("settings")}">${icon("settings")}<span class="update-dot" aria-hidden="true"></span></button>
        </div>
      </div>
      <div class="note-list" aria-live="polite"></div>
      <button class="back-to-top-button" data-action="back-to-top" aria-label="${t("backToTop")}" hidden>${icon("arrowBigUpDash")}</button>
      <button class="create-button" data-action="create" aria-label="${t("createNote")}">${icon("plus")}</button>`;
    const list = main.querySelector<HTMLElement>(".note-list")!;
    if (notes.length === 0) {
      main.classList.add("is-empty");
      list.innerHTML = `<div class="empty-state"><p>${t("noNotes")}</p></div>`;
      const createArrow = document.createElement("div");
      createArrow.className = "empty-create-arrow";
      createArrow.setAttribute("aria-hidden", "true");
      createArrow.innerHTML = `<img src="${curvedArrowUrl}" alt="">`;
      main.append(createArrow);
    } else {
      resetConfirmation = renderCards(list, notes, {
        open: openNoteInNewWindow,
        context: showNoteContextMenu,
        primary: showCopyDialog,
        confirm: archiveFromHome,
      }, false, config.pinned_notes);
    }
    main.querySelector('[data-action="show-archive"]')?.addEventListener("click", renderArchive);
    main.querySelector('[data-action="settings"]')?.addEventListener("click", renderSettings);
    main.querySelector('[data-action="create"]')?.addEventListener("click", showCreateDialog);
    const title = main.querySelector<HTMLElement>(".home-title")!;
    const backToTop = main.querySelector<HTMLButtonElement>('[data-action="back-to-top"]')!;
    const syncBackToTop = () => {
      backToTop.hidden = main.scrollTop <= title.offsetTop + title.offsetHeight;
    };
    main.addEventListener("scroll", syncBackToTop, { passive: true });
    backToTop.addEventListener("click", () => main.scrollTo({ top: 0, behavior: "smooth" }));
    shell.append(main);
    labelControls(main);
    main.scrollTop = scrollTop;
    syncBackToTop();
    attachOverlayScrollbar(main);
  }

  async function renderArchive(): Promise<void> {
    const scrollTop = document.querySelector(".archive-page")?.scrollTop ?? 0;
    const shell = pageShell("", renderHome);
    const page = pageGeneration;
    const main = document.createElement("main");
    main.className = "archive-page";
    main.innerHTML = `
      <div class="archive-heading"><h1>${t("archiveTitle")}</h1></div>
      <div class="note-list" aria-live="polite"></div>`;
    const list = main.querySelector<HTMLElement>(".note-list")!;
    list.setAttribute("aria-busy", "true");
    list.innerHTML = `<div class="empty-state" role="status"><p>${t("opening")}</p></div>`;
    shell.append(main);
    labelControls(main);
    attachOverlayScrollbar(main);
    let archivedNotes: NoteSummary[] = [];
    try {
      archivedNotes = await api.listArchivedNotes();
    } catch (error) {
      if (page !== pageGeneration) return;
      list.removeAttribute("aria-busy");
      list.innerHTML = `<div class="empty-state"><p>${t("archiveFailed")}</p>
        <button class="button" data-action="retry">${t("retry")}</button></div>`;
      list.querySelector("button")?.addEventListener("click", renderArchive);
      showError(error);
      return;
    }
    if (page !== pageGeneration) return;
    void api.legacyArchiveCount().then((count) => {
      if (!count || !main.isConnected) return;
      const button = document.createElement("button");
      button.className = "button";
      button.textContent = t("importLegacy", { count });
      button.onclick = () => modal({
        title: t("archive"), message: t("importMessage", { count }),
        actions: [
          { label: t("cancel"), run: () => {} },
          { label: t("importConfirm"), kind: "primary", run: async () => {
            await api.importLegacyArchive();
            await renderArchive();
          } },
        ],
      });
      main.querySelector(".archive-heading")?.append(button);
    }).catch(showError);
    list.removeAttribute("aria-busy");
    list.replaceChildren();
    if (archivedNotes.length === 0) {
      main.classList.add("is-empty");
      list.innerHTML = `<div class="empty-state"><p>${t("noArchivedNotes")}</p></div>`;
    } else {
      resetConfirmation = renderCards(list, archivedNotes, {
        open: async (name) => {
          const note = await api.openArchivedNote(name);
          if (!main.isConnected) return;
          modal({
            title: name.replace(/\.md$/i, ""), message: readOnlyBody(note),
            actions: [
              { label: t("close"), id: "cancel", run: () => {} },
              { label: t("restore"), kind: "primary", run: () => restoreArchivedNote(name) },
            ],
          });
        },
        context: showArchivedNoteContextMenu,
        primary: restoreArchivedNote,
        confirm: async (name) => {
          await api.deleteArchivedNote(name);
          if (main.isConnected) await renderArchive();
        },
      }, true);
    }
    main.scrollTop = scrollTop;
  }

  async function restoreArchivedNote(name: string): Promise<void> {
    const restored = await api.restoreArchivedNote(name);
    if (document.querySelector(".archive-page")) await renderArchive();
    else if (document.querySelector(".home-page")) await renderHome();
    showToast(t("restoreDone", { name: restored ?? name }));
  }

  function notifyArchived(name: string): void {
    showToast(t("archived"), "info", "default", { label: t("undo"), run: () => restoreArchivedNote(name) });
  }

  async function archiveFromHome(name: string): Promise<void> {
    const archived = await api.archiveNote(name);
    if (document.querySelector(".home-page")) await renderHome();
    notifyArchived(archived ?? name);
  }

  function availableNoteName(defaultStem: string): string {
    const existingNames = new Set(notes.map((note) => note.name.toLocaleLowerCase()));
    let defaultName = defaultStem;
    let suffix = 2;
    while (existingNames.has(`${defaultName}.md`.toLocaleLowerCase())) {
      defaultName = `${defaultStem} (${suffix})`;
      suffix += 1;
    }
    return defaultName;
  }

  async function openCreatedNote(name: string, focus: boolean): Promise<void> {
    try {
      await api.openNoteWindow(name, focus);
    } catch {
      modal({
        message: t("retryOpening", { name }),
        actions: [
          { label: t("cancel"), run: () => {} },
          { label: t("reopen"), kind: "primary", run: async () => { await api.openNoteWindow(name, focus); } },
        ],
      });
    }
  }

  function showCreateDialog(): void {
    showNoteNameDialog({
      title: t("createNote"),
      defaultName: availableNoteName(defaultNewNoteStem()),
      confirmLabel: t("create"),
      run: async (name) => {
        const created = await api.createNote(name);
        await openCreatedNote(created.name, true);
        if (windowRole === "main") await renderHome();
      },
    });
  }

  function defaultNewNoteStem(): string {
    const today = new Date();
    return [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");
  }

  async function quickCreateNote(): Promise<void> {
    if (creatingNote) return;
    creatingNote = true;
    try {
      if (noteSession.note && !(await saveNow())) return;
      // The repository allocates a unique name under its file lock.
      const created = await api.createNote(defaultNewNoteStem());
      await openCreatedNote(created.name, true);
    } catch (error) {
      showError(error);
    } finally {
      creatingNote = false;
    }
  }

  function showCopyDialog(sourceName: string): void {
    const sourceStem = sourceName.replace(/\.md$/i, "");
    const copy = async (name: string, open = false) => {
      const copied = await api.duplicateNote(sourceName, name);
      if (open) await openCreatedNote(copied.name, false);
      await renderHome();
    };
    showNoteNameDialog({
      title: t("copy"),
      defaultName: availableNoteName(`${sourceStem} ${t("copySuffix")}`),
      confirmLabel: t("createCopy"),
      run: copy,
      alternate: { label: t("copyAndOpen"), run: (name) => copy(name, true) },
    });
  }

  function showNoteContextMenu(sourceName: string, x: number, y: number): void {
    noteContextMenuCleanup?.();
    const menu = document.createElement("div");
    const isPinned = isNotePinned(sourceName);
    const pinned = notes.filter((note) => note.pinned ?? config.pinned_notes?.includes(note.name));
    const index = pinned.findIndex((note) => note.name === sourceName);
    menu.className = "note-context-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", t("noteActions", { name: sourceName }));
    menu.innerHTML = `
      <button type="button" role="menuitem" data-action="pin">${icon("arrowUpToLine")}<span>${escapeHtml(t(isPinned ? "unpinNote" : "pinNote"))}</span></button>
      ${index > 0 ? `<button type="button" role="menuitem" data-move="-1">${icon("chevronUp")}<span>${t("moveUp")}</span></button>` : ""}
      ${index >= 0 && index + 1 < pinned.length ? `<button type="button" role="menuitem" data-move="1">${icon("chevronDown")}<span>${t("moveDown")}</span></button>` : ""}
      <button type="button" role="menuitem" data-action="open-editor">${icon("filePenLine")}<span>${escapeHtml(t("openInEditor"))}</span></button>
      <button type="button" role="menuitem" data-action="copy">${icon("copy")}<span>${escapeHtml(t("contextCopy"))}</span></button>
      <button type="button" role="menuitem" data-action="rename">${icon("pencil")}<span>${escapeHtml(t("rename"))}</span></button>
      <div class="note-context-separator" role="separator"></div>
      <button type="button" role="menuitem" data-action="archive">${icon("archive")}<span>${escapeHtml(t("archive"))}</span></button>
      <button class="danger" type="button" role="menuitem" data-action="trash" aria-label="${escapeHtml(t("moveNoteToRecycleBin", { name: sourceName }))}">${icon("trash")}<span>${escapeHtml(t("moveToRecycleBin"))}</span></button>`;
    const close = openContextMenu(menu, x, y, () => { noteContextMenuCleanup = null; });
    noteContextMenuCleanup = close;

    for (const button of menu.querySelectorAll<HTMLButtonElement>("[data-move]")) {
      button.onclick = async () => {
        close();
        try {
          config.pinned_notes = await api.movePinnedNote(sourceName, button.dataset.move === "1" ? 1 : -1);
          await renderHome();
        } catch (error) { showError(error); }
      };
    }
    const renameButton = menu.querySelector<HTMLButtonElement>('[data-action="rename"]')!;
    renameButton.addEventListener("click", async () => {
      close();
      try {
        const status = await api.requestNoteRename(sourceName);
        if (status === "available") showRenameDialog(sourceName);
      } catch (error) {
        showError(error);
      }
    });
    menu.querySelector<HTMLButtonElement>('[data-action="open-editor"]')?.addEventListener("click", async () => {
      close();
      try {
        await api.openNoteInEditor(sourceName);
      } catch (error) {
        showError(error);
      }
    });
    menu.querySelector<HTMLButtonElement>('[data-action="copy"]')?.addEventListener("click", () => {
      close();
      showCopyDialog(sourceName);
    });
    menu.querySelector<HTMLButtonElement>('[data-action="pin"]')?.addEventListener("click", async () => {
      close();
      try {
        config.pinned_notes = await api.setNotePinned(sourceName, !isPinned);
        await renderHome();
      } catch (error) {
        showError(error);
      }
    });
    menu.querySelector<HTMLButtonElement>('[data-action="archive"]')?.addEventListener("click", async () => {
      close();
      try {
        await archiveFromHome(sourceName);
      } catch (error) {
        showError(error);
      }
    });
    const trashButton = menu.querySelector<HTMLButtonElement>('[data-action="trash"]')!;
    let trashConfirmed = false;
    trashButton.addEventListener("click", async () => {
      if (!trashConfirmed) {
        trashConfirmed = true;
        trashButton.classList.add("confirm");
        trashButton.innerHTML = `${icon("check")}<span>${escapeHtml(t("confirmMoveToRecycleBin"))}</span>`;
        trashButton.setAttribute("aria-label", t("confirmMoveToRecycleBin"));
        return;
      }
      close();
      try {
        await api.moveNoteToTrash(sourceName);
        await renderHome();
      } catch (error) {
        showError(error);
      }
    });
    menu.querySelector<HTMLButtonElement>('[data-action="pin"]')?.focus({ preventScroll: true });
  }

  function showArchivedNoteContextMenu(sourceName: string, x: number, y: number): void {
    noteContextMenuCleanup?.();
    const menu = document.createElement("div");
    menu.className = "note-context-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", t("archivedNoteActions", { name: sourceName }));
    menu.innerHTML = `
      <button type="button" role="menuitem" data-action="restore">${icon("undo2")}<span>${escapeHtml(t("restore"))}</span></button>
      <button class="danger" type="button" role="menuitem" data-action="trash" aria-label="${escapeHtml(t("moveNoteToRecycleBin", { name: sourceName }))}">${icon("trash")}<span>${escapeHtml(t("moveToRecycleBin"))}</span></button>`;
    const close = openContextMenu(menu, x, y, () => { noteContextMenuCleanup = null; });
    noteContextMenuCleanup = close;

    const restoreButton = menu.querySelector<HTMLButtonElement>('[data-action="restore"]')!;
    restoreButton.addEventListener("click", async () => {
      close();
      await restoreArchivedNote(sourceName).catch(showError);
    });
    const trashButton = menu.querySelector<HTMLButtonElement>('[data-action="trash"]')!;
    let trashConfirmed = false;
    trashButton.addEventListener("click", async () => {
      if (!trashConfirmed) {
        trashConfirmed = true;
        trashButton.classList.add("confirm");
        trashButton.innerHTML = `${icon("check")}<span>${escapeHtml(t("confirmMoveToRecycleBin"))}</span>`;
        trashButton.setAttribute("aria-label", t("confirmMoveToRecycleBin"));
        return;
      }
      close();
      try {
        await api.deleteArchivedNote(sourceName);
        await renderArchive();
      } catch (error) {
        showError(error);
      }
    });
    restoreButton.focus({ preventScroll: true });
  }

  async function openNoteInNewWindow(name: string): Promise<void> {
    try {
      await api.openNoteWindow(name);
    } catch (error) {
      showError(error);
    }
  }

  function showRenameDialog(sourceName: string): void {
    showNoteNameDialog({
      title: t("rename"),
      defaultName: sourceName.replace(/\.md$/i, ""),
      confirmLabel: t("rename"),
      renameFeedback: true,
      run: async (name) => {
        await api.renameNote(sourceName, name);
        await renderHome();
      },
    });
  }

  return {
    quickCreateNote, refreshHomeOnFocus, renderArchive, renderHome, showCreateDialog,
    leavePage, closeMenu: () => noteContextMenuCleanup?.(),
  };
}
