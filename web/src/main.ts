import "./styles.css";
import type { AppConfig, NoteBackground, OpenedNote } from "./types";
import { noteActions } from "./pages/note-actions";
import { createDialogs } from "./components/dialog";
import { escapeHtml } from "./components/icons";
import { showError, showToast, errorMessage } from "./components/toast";
import { connectApi, type DesktopApi } from "./api";
import type { EditorController } from "./editor/editor";
import { createSelectionVisibilityCoordinator, trackWindowActivity } from "./editor/selection-visibility";
import { setLanguage, t } from "./i18n";
import { NoteSession } from "./note-session";
import { prepareForWindowStartup, syncPinButtons } from "./window-controls";
import { createLibrary } from "./pages/library";
import { createSettings } from "./pages/settings";
import { labelControls, noteBackground } from "./pages/common";
import { createWindowFrame } from "./components/window-frame";
import { createTitleBar } from "./components/title-bar";
import { createToolbar } from "./components/toolbar";

const app = document.querySelector<HTMLElement>("#app")!;
const releaseStartupFocus = prepareForWindowStartup();
const { modal, showNoteNameDialog } = createDialogs(syncInteractionState);

let api: DesktopApi;
let actions: ReturnType<typeof noteActions>;
let startupStage = "bootstrap";
let config: AppConfig;
const noteSession = new NoteSession(
  (note, content, force) => api.saveNote(note, content, force),
  (issue) => actions.showIssue(issue),
  reportCurrentUpdateReadiness,
);
let windowRole: "main" | "note" = "main";
let editor: EditorController | null = null;
let editorModule: typeof import("./editor/editor") | undefined;
trackWindowActivity(window, () => editor?.clearSelection());
let saveTimer: number | null = null;
let maxSaveTimer: number | null = null;
let positionTimer: number | null = null;
let savedPosition = 0;
let positionWrite = Promise.resolve();
let closing = false;
let refreshEditorControls: (() => void) | null = null;
let reportedUpdateReady: boolean | null = null;

const DEFAULT_EDITOR_FONT = "DengXian";

let library: ReturnType<typeof createLibrary>;
let settings: ReturnType<typeof createSettings>;
let controls: ReturnType<typeof createToolbar>;
let frame: ReturnType<typeof createWindowFrame>;
let titleBar: ReturnType<typeof createTitleBar>;

function applyEditorAppearance(): void {
  const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const dark = config.theme === "dark" || (config.theme !== "light" && systemDark);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.classList.toggle("compact-list", Boolean(config.compact_list));
  const family = config.editor_font.trim() || DEFAULT_EDITOR_FONT;
  const escapedFamily = family.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  document.documentElement.style.setProperty(
    "--editor-font-family",
    `"${escapedFamily}", "Microsoft YaHei", sans-serif`,
  );
  document.documentElement.style.setProperty("--editor-font-size", `${config.editor_font_size}px`);
  document.documentElement.style.setProperty(
    "--editor-structure-color",
    dark ? `color-mix(in srgb, ${config.editor_highlight_color} 52%, white)` : config.editor_highlight_color,
  );
  document.documentElement.classList.toggle("heading-divider-enabled", config.heading_divider);
}

function pageShell(
  title: string,
  back: (() => void) | null,
  quietTitleBar = false,
  showUpdateOnBack = true,
  onRename: ((requestedName: string) => Promise<string | null>) | null = null,
): HTMLElement {
  library.leavePage();
  titleBar.closeMenu();
  frame.detachScrollbar();
  controls.destroy();
  refreshEditorControls = null;
  if (positionTimer !== null) window.clearTimeout(positionTimer);
  positionTimer = null;
  editor?.destroy();
  editor = null;
  app.replaceChildren();
  const shell = document.createElement("div");
  shell.className = "app-shell";
  shell.classList.toggle("quiet-title-bar", quietTitleBar);
  shell.append(titleBar.titleBar(title, back, showUpdateOnBack, onRename));
  frame.appendResizeHandles(shell);
  app.append(shell);
  labelControls(shell);
  return shell;
}

function setCurrentNoteBackground(shell: HTMLElement, background: NoteBackground): void {
  if (!noteSession.note || noteSession.note.background === background) return;
  noteSession.edit({ background });
  shell.dataset.noteBackground = background;
  reportUpdateReady(false);
  scheduleSave();
}

async function openNote(name: string, showToolbarOnOpen = true, initialNote?: OpenedNote | null): Promise<boolean> {
  try {
    if (initialNote && initialNote.name.toLowerCase() !== name.toLowerCase()) {
      throw new Error(t("noteWindowLoadFailed"));
    }
    if (!initialNote && !(await api.acquireNote(name))) return false;
    await showNote(initialNote ?? await api.openNote(name), showToolbarOnOpen);
    return true;
  } catch (error) {
    showError(error);
    if (windowRole === "note") throw error;
    else await library.renderHome();
    return false;
  }
}

async function showNote(note: OpenedNote, showToolbarOnOpen = true): Promise<void> {
  editorModule ??= await import("./editor/editor");
  noteSession.load({ ...note, background: noteBackground(note.background) });
  reportCurrentUpdateReadiness();
  const shell = pageShell(note.name, null, true, true, renameCurrentNote);
  shell.dataset.noteBackground = noteSession.note!.background;
  const main = document.createElement("main");
  main.className = "note-page";
  main.innerHTML = `<div class="editor-host"></div><div class="format-toolbar" aria-label="${t("formatToolbar")}"></div>`;
  const host = main.querySelector<HTMLElement>(".editor-host")!;
  const toolbar = main.querySelector<HTMLElement>(".format-toolbar")!;
  toolbar.addEventListener("mousedown", (event) => event.preventDefault());
  let noteEditor: EditorController | null = null;
  const selectionVisibility = createSelectionVisibilityCoordinator(
    toolbar,
    () => noteEditor,
  );
  host.addEventListener("pointerdown", selectionVisibility.editorPressStarted, true);
  host.addEventListener("mousedown", selectionVisibility.editorPressStarted, true);
  const created = editorModule.createEditor(host, noteSession.content, {
    onChange: handleContentChange,
    onDocumentChange: handleContentChange,
    onFocusChange: (focused) => {
      if (!focused && main.querySelector(".editor-settings-popover.visible, .date-picker:not([hidden])")) return;
      selectionVisibility.focusChanged(focused && noteEditor?.mode === "wysiwyg");
    },
    onSelectionChange: (reveal) => {
      controls.updateToolbar();
      selectionVisibility.selectionChanged(reveal);
    },
    onInsertBlankLine: () => selectionVisibility.show(),
  });
  noteEditor = created.controller;
  editor = noteEditor;
  host.addEventListener("mousedown", (event) => {
    if (!noteEditor?.handleDocumentTailPress(event)) return;
    selectionVisibility.show();
  }, true);
  noteSession.load(noteSession.note, created.snapshot.markdown);
  if (created.snapshot.mode !== "raw") {
    refreshEditorControls = () => {
      controls.destroy();
      toolbar.setAttribute("aria-label", t("formatToolbar"));
      controls.renderToolbar(toolbar, () => selectionVisibility.focusChanged(false));
    };
    refreshEditorControls();
  } else {
    toolbar.classList.add("is-unavailable");
    showToast(t("rawNotice"));
  }
  shell.append(main);
  labelControls(main);
  frame.attachOverlayScrollbar(host);
  const scroller = host.querySelector<HTMLElement>(".raw-editor") ?? host;
  savedPosition = note.reading_position ?? 0;
  scroller.scrollTop = savedPosition;
  scroller.addEventListener("scroll", () => {
    if (editor !== noteEditor) return;
    if (positionTimer !== null) window.clearTimeout(positionTimer);
    positionTimer = window.setTimeout(() => void rememberPosition(), 2000);
  }, { passive: true });
  window.setTimeout(() => {
    if (editor !== noteEditor || !showToolbarOnOpen) return;
    noteEditor.focus();
    if (noteEditor.mode === "wysiwyg") selectionVisibility.show();
  }, 0);
}

function handleContentChange(content: string | (() => string)): void {
  noteSession.edit({ content });
  scheduleSave();
}

function scheduleSave(): void {
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void saveNow(), 400);
  maxSaveTimer ??= window.setTimeout(() => void saveNow(), 2500);
}

async function saveNow(force = false): Promise<boolean> {
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  if (maxSaveTimer !== null) window.clearTimeout(maxSaveTimer);
  saveTimer = maxSaveTimer = null;
  const ok = await noteSession.flush(force);
  if (!ok && noteSession.locked && !document.querySelector(".modal-backdrop")) actions.reopenIssue();
  return ok;
}

function readingPosition(): number {
  const scroller = document.querySelector<HTMLElement>(".raw-editor") ?? document.querySelector(".editor-host");
  return Math.max(0, Math.round(scroller?.scrollTop ?? 0));
}

async function rememberPosition(): Promise<void> {
  if (positionTimer !== null) window.clearTimeout(positionTimer);
  positionTimer = null;
  const name = noteSession.note?.name;
  const owner = editor;
  if (!name || !owner) return;
  const offset = readingPosition();
  // A blur or close can arrive while an earlier scroll checkpoint is in flight.
  positionWrite = positionWrite.then(async () => {
    if (owner !== editor || name !== noteSession.note?.name || offset === savedPosition) return;
    await api.setReadingPosition(name, offset);
    if (owner === editor) savedPosition = offset;
  }).catch(() => {
    // Leave the previous checkpoint intact so a later blur can retry.
  });
  return positionWrite;
}

async function renameCurrentNote(requestedName: string): Promise<string | null> {
  const previousContent = noteSession.content;
  const previousBackground = noteSession.note?.background;
  const renamed = await noteSession.rename(requestedName, (note, name) => api.renameNote(note.name, name));
  if (!renamed) return null;
  if (!noteSession.dirty && !noteSession.locked && (
    noteSession.content !== previousContent || renamed.background !== previousBackground
  )) await showNote(renamed, false);
  if (noteSession.dirty) scheduleSave();
  return renamed.name;
}

async function closeApplication(): Promise<void> {
  if (closing || actions.busy || document.querySelector(".modal-backdrop")) {
    await api.cancelClose();
    return;
  }
  closing = true;
  syncInteractionState();
  try {
    if (!(await saveNow())) {
      await api.cancelClose();
      return;
    }
    await Promise.all([rememberPosition(), controls.flush()]);
    await api.closeWindow();
  } catch (error) {
    showError(error);
    await api.cancelClose();
  } finally {
    closing = false;
    syncInteractionState();
  }
}

declare global {
  interface Window {
    desktopNotesCommand?: (current: string, target: string | null) => Promise<string>;
    desktopNotesRequestClose?: () => void;
    desktopNotesRefreshHome?: () => void;
    desktopNotesPreferences?: (preferences: Partial<AppConfig>) => void;
    desktopNotesShowHome?: () => void;
    desktopNotesBeginRename?: () => void;
    desktopNotesShowAuxiliaryLoadFailure?: () => void;
    desktopNotesRefreshUpdateState?: () => void;
  }
}

window.desktopNotesRequestClose = () => void closeApplication();
let composing = false;
window.addEventListener("compositionstart", () => { composing = true; }, true);
window.addEventListener("compositionend", () => { composing = false; }, true);
window.desktopNotesCommand = async (current, target) => {
  if (windowRole !== "note" || noteSession.note?.name !== current || composing || noteSession.mutating) {
    return "WINDOW_BUSY";
  }
  if (noteSession.locked) return actions.saveError;
  if (app.inert || closing || actions.busy || document.querySelector(".modal-backdrop, .title-rename-input")) {
    return "WINDOW_BUSY";
  }
  try {
    if (target === null) {
      await closeApplication();
      return noteSession.locked ? actions.saveError : "closing";
    }
    const result = await actions.switchTo(target);
    return noteSession.locked ? actions.saveError : result;
  } catch (error) {
    return error instanceof Error && error.name === "NoteNotFoundError" ? "NOTE_NOT_FOUND" : "APP_UNAVAILABLE";
  }
};
window.desktopNotesPreferences = (preferences) => {
  const languageChanged = preferences.language && preferences.language !== config.language;
  Object.assign(config, preferences);
  applyEditorAppearance();
  controls.updateFontSizeButtons();
  if (languageChanged) {
    setLanguage(config.language);
    editor?.refreshDates?.();
    titleBar.closeMenu();
    syncPinButtons(app, config.always_on_top);
    for (const [selector, key] of [
      ["minimize", "minimize"], ["note-menu", "moreActions"], ["close", "close"],
    ] as const) {
      const control = app.querySelector<HTMLElement>(`.title-bar [data-action="${selector}"]`);
      if (control) {
        control.title = t(key);
        control.setAttribute("aria-label", t(key));
      }
    }
    const title = document.querySelector<HTMLElement>(".window-title-text.is-renamable");
    if (title) title.title = t("doubleClickRename");
  }
  refreshEditorControls?.();
  controls.updateToolbar();
};
window.desktopNotesRefreshHome = () => {
  if (document.querySelector(".home-page")) void library.refreshHomeOnFocus(true);
};
window.desktopNotesShowHome = () => {
  if (!document.querySelector(".home-page") && !app.inert) void library.renderHome();
};
window.desktopNotesBeginRename = () => titleBar.rename();
window.desktopNotesShowAuxiliaryLoadFailure = () => showError(new Error(t("noteWindowLoadFailed")));
window.desktopNotesRefreshUpdateState = () => {
  void settings.refreshUpdateState();
};

function reportUpdateReady(ready: boolean): void {
  if (typeof api.setUpdateReady !== "function") return;
  if (reportedUpdateReady === ready) return;
  reportedUpdateReady = ready;
  void api.setUpdateReady(ready).catch(() => {
    if (reportedUpdateReady === ready) reportedUpdateReady = null;
  });
}

function syncInteractionState(): void {
  app.inert = closing || actions?.busy || Boolean(document.querySelector(".modal-backdrop"));
  reportCurrentUpdateReadiness();
}

function reportCurrentUpdateReadiness(): void {
  reportUpdateReady(
    !noteSession.dirty && !noteSession.saving && !noteSession.locked && !actions?.busy
      && !document.querySelector(".modal-backdrop, .title-rename-input"),
  );
}

function interactionInProgress(): boolean {
  return app.inert || composing || closing || actions.busy || Boolean(document.querySelector(
    ".modal-backdrop, .title-rename-input, .note-window-menu, .date-picker:not([hidden]), .editor-settings-popover.visible",
  ));
}

function backgroundRefreshPaused(): boolean {
  return interactionInProgress() || document.hidden || noteSession.dirty ||
    (document.hasFocus() && Boolean(document.activeElement?.closest(".editor-host")));
}

function visibleLines(): Map<HTMLElement, string> {
  const lines = new Map<HTMLElement, string>();
  for (const row of document.querySelectorAll<HTMLElement>(".ProseMirror :is(p,h1,h2,h3,h4,h5,h6)")) {
    const checkbox = row.closest("li")?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    lines.set(row, (checkbox ? String(checkbox.checked) : "") + row.textContent);
  }
  return lines;
}

function highlightChanges(previous: Map<HTMLElement, string>): void {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const counts = new Map<string, number>();
  for (const line of previous.values()) counts.set(line, (counts.get(line) ?? 0) + 1);
  for (const [row, line] of visibleLines()) {
    const remaining = counts.get(line) ?? 0;
    if (remaining) counts.set(line, remaining - 1);
    else if (line) row.animate?.(
      [{ backgroundColor: "rgba(240, 184, 56, .32)" }, { backgroundColor: "transparent" }],
      { duration: 2400, easing: "ease-in" },
    );
  }
}

async function checkExternalChange(background = false): Promise<void> {
  if (app.inert || !noteSession.note) return;
  if (background ? backgroundRefreshPaused() : interactionInProgress()) return;
  const { revision } = noteSession.note;
  try {
    const disk = await noteSession.refresh((name) =>
      background ? api.changedNote(name, revision) : api.openNote(name));
    if (disk && !(background ? backgroundRefreshPaused() : interactionInProgress())) {
      const previous = visibleLines();
      await showNote({ ...disk, reading_position: readingPosition() }, false);
      highlightChanges(previous);
      if (!background) showToast(t("externalReloaded"));
    }
  } catch (error) {
    if (background) {
      console.warn("Background note refresh failed", error);
      return;
    }
    if (!error || typeof error !== "object" || !("name" in error) || error.name !== "NoteNotFoundError") {
      showError(error);
      return;
    }
    if (noteSession.dirty) {
      noteSession.block();
      actions.showIssue({ kind: "missing" });
    } else if (windowRole === "note") {
      await api.showMainWindow();
      await api.closeWindow();
    } else {
      await library.renderHome();
    }
  }
}

async function start(): Promise<void> {
  app.innerHTML = `<div class="loading"><span>Bitty</span><p>${t("opening")}</p></div>`;
  api = await connectApi();
  const bootstrap = await api.bootstrap();
  config = bootstrap.config;
  actions = noteActions({
    api, session: noteSession, save: saveNow, show: showNote,
    rememberPosition, sync: syncInteractionState, modal, showNoteNameDialog,
  });
  config.auto_update ??= true;
  config.pinned_notes ??= [];
  windowRole = bootstrap.window_role;
  setLanguage(config.language);
  frame = createWindowFrame(api);
  const pageTools = {
    api, config, modal, pageShell, attachOverlayScrollbar: frame.attachOverlayScrollbar,
    reportCurrentUpdateReadiness,
  };
  config.auto_update = bootstrap.update_state.auto_update;
  settings = createSettings({
    ...pageTools, appVersion: bootstrap.app_version, updateState: bootstrap.update_state,
    applyEditorAppearance, renderHome: () => library.renderHome(),
  });
  library = createLibrary({
    ...pageTools, showNoteNameDialog, noteSession, windowRole, initialNotes: bootstrap.notes,
    saveNow, updateNeedsAttention: settings.updateNeedsAttention, renderSettings: settings.renderSettings,
  });
  titleBar = createTitleBar({
    api, config, actions, noteSession, windowRole, initialNotes: bootstrap.notes,
    beginWindowInteraction: frame.beginWindowInteraction, setCurrentNoteBackground,
    quickCreateNote: library.quickCreateNote, saveNow, closeApplication,
    updateNeedsAttention: settings.updateNeedsAttention, reportUpdateReady, reportCurrentUpdateReadiness,
  });
  controls = createToolbar({
    api, config, noteSession, getEditor: () => editor, systemFonts: bootstrap.system_fonts, applyEditorAppearance,
  });
  applyEditorAppearance();
  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener("change", applyEditorAppearance);
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || app.inert) return;
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      const key = event.key.toLowerCase();
      if (key === "n" || key === "w") {
        event.preventDefault();
        if (event.repeat) return;
        titleBar.closeMenu();
        library.closeMenu();
        if (key === "w") void closeApplication();
        else if (windowRole === "note") void library.quickCreateNote();
        else library.showCreateDialog();
        return;
      }
    }
    if (event.key === "F2" && windowRole === "note" && !event.repeat) {
      event.preventDefault();
      titleBar.closeMenu();
      titleBar.rename();
      return;
    }
    editorModule?.handleWindowEditorHistoryShortcut(event, editor);
  });
  window.addEventListener("blur", () => {
    if (noteSession.dirty && !noteSession.locked) void saveNow();
    void rememberPosition();
  });
  window.addEventListener("focus", () => {
    void checkExternalChange();
    if (windowRole === "note") void titleBar.syncPin();
    if (document.querySelector(".home-page")) void library.refreshHomeOnFocus();
  });
  startupStage = "note";
  let openedInitialNote = false;
  if (windowRole === "note" && bootstrap.initial_note) {
    openedInitialNote = await openNote(bootstrap.initial_note, false, bootstrap.initial_note_data);
  }
  if (windowRole === "main") await library.renderHome(false);
  if (!openedInitialNote && windowRole === "note") {
    app.innerHTML = `<div class="fatal-error"><h1>${t("startupFailed")}</h1><p>${t("noteWindowLoadFailed")}</p></div>`;
    await api.closeWindow();
    return;
  }
  if (windowRole === "main" && bootstrap.update_result) {
    showToast(
      bootstrap.update_result.status === "success"
        ? t("updateSucceeded", { version: bootstrap.update_result.version })
        : t("updateFailed"),
      bootstrap.update_result.status === "success" ? "info" : "warning",
    );
  }
  if (windowRole === "main") {
    settings.showAvailableUpdateOnce(bootstrap.update_state);
    if (bootstrap.config_recovered) {
      modal({ title: t("settings"), message: t("configRecovered"), actions: [
        { label: t("acknowledge"), run: () => {} },
        { label: t("settings"), kind: "primary", run: settings.renderSettings },
      ] });
    } else if (config.ask_autostart) {
      modal({ title: t("askAutostart"), message: t("autostartLater"), actions: [
        { label: t("notNow"), id: "cancel", run: () => api.setAutostart(false) },
        { label: t("enable"), kind: "primary", run: async () => {
          await api.setAutostart(true);
          config.autostart = true;
        } },
      ] });
    }
  }
  startupStage = "frontend";
  await api.windowReady?.(noteSession.note?.name ?? null);
  if (openedInitialNote) {
    const timer = window.setInterval(() => void checkExternalChange(true), 1200);
    window.addEventListener("pagehide", () => window.clearInterval(timer), { once: true });
  }
  // The native WebView is hidden until windowReady reveals it. An earlier
  // focus request is discarded by WebView2 during the first activation.
  if (openedInitialNote && bootstrap.focus_editor) {
    releaseStartupFocus();
    editor?.focus();
  }
}

export const startup = start().catch((error) => {
  app.innerHTML = `<div class="fatal-error"><h1>${t("startupFailed")}</h1><p>${escapeHtml(errorMessage(error))}</p></div>`;
  if (api?.windowFailed) void api.windowFailed(startupStage).catch(() => {});
});
