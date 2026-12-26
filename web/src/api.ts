import type {
  BootstrapData,
  MigrationPreview,
  MigrationResult,
  Theme,
  OpenedNote,
  SaveResult,
  UpdateState,
} from "./types";
import type { AppLanguage, LanguagePreference, TextHighlightColor } from "./types";
import { t } from "./i18n";

interface PythonApi {
  bootstrap(): Promise<BootstrapData>;
  window_ready(noteName: string | null): Promise<void>;
  window_failed(stage: string): Promise<boolean>;
  save_draft_copy(current: string, name: string, content: string, hasBom: boolean,
    newline: string, background: string, header: string): Promise<OpenedNote | null>;
  switch_note(current: string, target: string): Promise<OpenedNote | null>;
  save_as_note(current: string, name: string, revision: string): Promise<OpenedNote | null>;
  open_archived_note(name: string): Promise<OpenedNote>;
  legacy_archive_count(): Promise<number>;
  import_legacy_archive(): Promise<void>;
  set_reading_position(name: string, offset: number): Promise<void>;
  list_quick_notes(current: string): Promise<BootstrapData["notes"]>;
  set_appearance(theme: Theme, compact: boolean): Promise<void>;
  get_update_state(): Promise<UpdateState>;
  move_pinned_note(name: string, direction: -1 | 1): Promise<string[]>;
  preview_migration(path: string): Promise<MigrationPreview>;
  list_notes(): Promise<BootstrapData["notes"]>;
  list_archived_notes(): Promise<BootstrapData["notes"]>;
  create_note(name: string): Promise<OpenedNote>;
  duplicate_note(name: string, requestedName: string): Promise<OpenedNote>;
  rename_note(name: string, requestedName: string): Promise<OpenedNote>;
  acquire_note(name: string): Promise<{ available: boolean }>;
  open_note_window(name: string, focusEditor?: boolean): Promise<{ status: "opened" | "focused" }>;
  show_main_window(): Promise<void>;
  open_note_in_editor(name: string): Promise<void>;
  request_note_rename(name: string): Promise<{ status: "available" | "focused" }>;
  open_agent_instructions(): Promise<void>;
  install_agent_skill(): Promise<"installed" | "existing">;
  changed_note(name: string, revision: string): Promise<OpenedNote | null>;
  open_note(name: string): Promise<OpenedNote>;
  save_note(
    name: string,
    content: string,
    revision: string,
    hasBom: boolean,
    newline: "\n" | "\r\n",
    background: string,
    force: boolean,
  ): Promise<SaveResult>;
  recreate_note(
    name: string,
    content: string,
    hasBom: boolean,
    newline: "\n" | "\r\n",
    background: string,
    header: string,
  ): Promise<OpenedNote>;
  archive_note(name: string): Promise<{ archived_name: string }>;
  trash_note(name: string): Promise<void>;
  set_note_pinned(name: string, pinned: boolean): Promise<{ pinned_notes: string[] }>;
  restore_archived_note(name: string): Promise<{ restored_name: string }>;
  delete_archived_note(name: string): Promise<void>;
  choose_directory(): Promise<string | null>;
  open_directory(path: string): Promise<void>;
  migrate_directory(path: string, preview: MigrationPreview): Promise<MigrationResult>;
  set_autostart(enabled: boolean): Promise<{ enabled: boolean }>;
  set_always_on_top(enabled: boolean): Promise<{ enabled: boolean }>;
  get_always_on_top(): Promise<{ enabled: boolean }>;
  set_editor_preferences(
    editorFont: BootstrapData["config"]["editor_font"],
    editorFontSize: number,
  ): Promise<{ editor_font: BootstrapData["config"]["editor_font"]; editor_font_size: number }>;
  set_heading_divider(enabled: boolean): Promise<{ enabled: boolean }>;
  set_editor_highlight_color(color: string): Promise<{ color: string }>;
  set_text_highlight_color(color: TextHighlightColor): Promise<{ color: TextHighlightColor }>;
  set_language(language: LanguagePreference): Promise<{ language: AppLanguage }>;
  check_update(force: boolean): Promise<UpdateState>;
  install_update(): Promise<UpdateState>;
  set_auto_update(enabled: boolean): Promise<{ enabled: boolean }>;
  set_update_ready(ready: boolean): Promise<void>;
  open_project_homepage(): Promise<void>;
  start_window_interaction(region: WindowInteractionRegion): Promise<void>;
  update_window_interaction(): Promise<void>;
  end_window_interaction(): Promise<void>;
  minimize_window(): Promise<void>;
  close_window(): Promise<void>;
  cancel_close(): Promise<void>;
}

export type WindowResizeEdge =
  | "left"
  | "right"
  | "top"
  | "top_left"
  | "top_right"
  | "bottom"
  | "bottom_left"
  | "bottom_right";

export type WindowInteractionRegion = "caption" | WindowResizeEdge;

declare global {
  interface Window {
    pywebview?: { api: PythonApi };
  }
}

export interface DesktopApi {
  bootstrap(): Promise<BootstrapData>;
  windowReady(noteName?: string | null): Promise<void>;
  windowFailed(stage: string): Promise<boolean>;
  saveDraftCopy(note: OpenedNote, name: string, content: string): Promise<OpenedNote | null>;
  switchNote(current: string, target: string): Promise<OpenedNote | null>;
  saveAsNote(current: string, name: string, revision: string): Promise<OpenedNote | null>;
  openArchivedNote(name: string): Promise<OpenedNote>;
  legacyArchiveCount(): Promise<number>;
  importLegacyArchive(): Promise<void>;
  setReadingPosition(name: string, offset: number): Promise<void>;
  listQuickNotes(current: string): Promise<BootstrapData["notes"]>;
  setAppearance(theme: Theme, compact: boolean): Promise<void>;
  getUpdateState(): Promise<UpdateState>;
  movePinnedNote(name: string, direction: -1 | 1): Promise<string[]>;
  previewMigration(path: string): Promise<MigrationPreview>;
  listNotes(): Promise<BootstrapData["notes"]>;
  listArchivedNotes(): Promise<BootstrapData["notes"]>;
  createNote(name: string): Promise<OpenedNote>;
  duplicateNote(name: string, requestedName: string): Promise<OpenedNote>;
  renameNote(name: string, requestedName: string): Promise<OpenedNote>;
  acquireNote(name: string): Promise<boolean>;
  openNoteWindow(name: string, focusEditor?: boolean): Promise<"opened" | "focused">;
  showMainWindow(): Promise<void>;
  openNoteInEditor(name: string): Promise<void>;
  requestNoteRename(name: string): Promise<"available" | "focused">;
  openAgentInstructions(): Promise<void>;
  installAgentSkill(): Promise<"installed" | "existing">;
  changedNote(name: string, revision: string): Promise<OpenedNote | null>;
  openNote(name: string): Promise<OpenedNote>;
  saveNote(note: OpenedNote, content: string, force?: boolean): Promise<SaveResult>;
  recreateNote(note: OpenedNote, content: string): Promise<OpenedNote>;
  archiveNote(name: string): Promise<string>;
  moveNoteToTrash(name: string): Promise<void>;
  setNotePinned(name: string, pinned: boolean): Promise<string[]>;
  restoreArchivedNote(name: string): Promise<string>;
  deleteArchivedNote(name: string): Promise<void>;
  chooseDirectory(): Promise<string | null>;
  openDirectory(path: string): Promise<void>;
  migrateDirectory(path: string, preview: MigrationPreview): Promise<MigrationResult>;
  setAutostart(enabled: boolean): Promise<void>;
  setAlwaysOnTop(enabled: boolean): Promise<void>;
  getAlwaysOnTop(): Promise<boolean>;
  setEditorPreferences(
    editorFont: BootstrapData["config"]["editor_font"],
    editorFontSize: number,
  ): Promise<void>;
  setHeadingDivider(enabled: boolean): Promise<void>;
  setEditorHighlightColor(color: string): Promise<string>;
  setTextHighlightColor(color: TextHighlightColor): Promise<TextHighlightColor>;
  setLanguage(language: LanguagePreference): Promise<AppLanguage>;
  checkUpdate(force?: boolean): Promise<UpdateState>;
  installUpdate(): Promise<UpdateState>;
  setAutoUpdate(enabled: boolean): Promise<boolean>;
  setUpdateReady(ready: boolean): Promise<void>;
  openProjectHomepage(): Promise<void>;
  startWindowInteraction(region: WindowInteractionRegion): Promise<void>;
  updateWindowInteraction(): Promise<void>;
  endWindowInteraction(): Promise<void>;
  minimizeWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  cancelClose(): Promise<void>;
}

function desktopApi(raw: PythonApi): DesktopApi {
  return {
    bootstrap: () => raw.bootstrap(),
    windowReady: (noteName = null) => raw.window_ready(noteName),
    windowFailed: (stage) => raw.window_failed(stage),
    saveDraftCopy: (note, name, content) => raw.save_draft_copy(
      note.name, name, content, note.has_bom, note.newline, note.background ?? "default", note.header ?? "",
    ),
    switchNote: (current, target) => raw.switch_note(current, target),
    saveAsNote: (current, name, revision) => raw.save_as_note(current, name, revision),
    openArchivedNote: (name) => raw.open_archived_note(name),
    legacyArchiveCount: () => raw.legacy_archive_count(),
    importLegacyArchive: () => raw.import_legacy_archive(),
    setReadingPosition: (name, offset) => raw.set_reading_position(name, offset),
    listQuickNotes: (current) => raw.list_quick_notes(current),
    setAppearance: (theme, compact) => raw.set_appearance(theme, compact),
    getUpdateState: () => raw.get_update_state(),
    movePinnedNote: (name, direction) => raw.move_pinned_note(name, direction),
    previewMigration: (path) => raw.preview_migration(path),
    listNotes: () => raw.list_notes(),
    listArchivedNotes: () => raw.list_archived_notes(),
    createNote: (name) => raw.create_note(name),
    duplicateNote: (name, requestedName) => raw.duplicate_note(name, requestedName),
    renameNote: (name, requestedName) => raw.rename_note(name, requestedName),
    acquireNote: async (name) => (await raw.acquire_note(name)).available,
    openNoteWindow: async (name, focusEditor = false) => (await raw.open_note_window(name, focusEditor)).status,
    showMainWindow: () => raw.show_main_window(),
    openNoteInEditor: (name) => raw.open_note_in_editor(name),
    requestNoteRename: async (name) => (await raw.request_note_rename(name)).status,
    openAgentInstructions: () => raw.open_agent_instructions(),
    installAgentSkill: () => raw.install_agent_skill(),
    changedNote: (name, revision) => raw.changed_note(name, revision),
    openNote: (name) => raw.open_note(name),
    saveNote: (note, content, force = false) =>
      raw.save_note(
        note.name,
        content,
        note.revision,
        note.has_bom,
        note.newline,
        note.background ?? "default",
        force,
      ),
    recreateNote: (note, content) =>
      raw.recreate_note(
        note.name,
        content,
        note.has_bom,
        note.newline,
        note.background ?? "default",
        note.header ?? "",
      ),
    archiveNote: async (name) => (await raw.archive_note(name)).archived_name,
    moveNoteToTrash: (name) => raw.trash_note(name),
    setNotePinned: async (name, pinned) => (await raw.set_note_pinned(name, pinned)).pinned_notes,
    restoreArchivedNote: async (name) => (await raw.restore_archived_note(name)).restored_name,
    deleteArchivedNote: (name) => raw.delete_archived_note(name),
    chooseDirectory: () => raw.choose_directory(),
    openDirectory: (path) => raw.open_directory(path),
    migrateDirectory: (path, preview) => raw.migrate_directory(path, preview),
    setAutostart: async (enabled) => {
      await raw.set_autostart(enabled);
    },
    setAlwaysOnTop: async (enabled) => {
      await raw.set_always_on_top(enabled);
    },
    getAlwaysOnTop: async () => (await raw.get_always_on_top()).enabled,
    setEditorPreferences: async (editorFont, editorFontSize) => {
      await raw.set_editor_preferences(editorFont, editorFontSize);
    },
    setHeadingDivider: async (enabled) => {
      await raw.set_heading_divider(enabled);
    },
    setEditorHighlightColor: async (color) => (
      await raw.set_editor_highlight_color(color)
    ).color,
    setTextHighlightColor: async (color) => (
      await raw.set_text_highlight_color(color)
    ).color,
    setLanguage: async (language) => (await raw.set_language(language)).language,
    checkUpdate: (force = false) => raw.check_update(force),
    installUpdate: () => raw.install_update(),
    setAutoUpdate: async (enabled) => (await raw.set_auto_update(enabled)).enabled,
    setUpdateReady: (ready) => raw.set_update_ready(ready),
    openProjectHomepage: () => raw.open_project_homepage(),
    startWindowInteraction: (region) => raw.start_window_interaction(region),
    updateWindowInteraction: () => raw.update_window_interaction(),
    endWindowInteraction: () => raw.end_window_interaction(),
    minimizeWindow: () => raw.minimize_window(),
    closeWindow: () => raw.close_window(),
    cancelClose: () => raw.cancel_close(),
  };
}

export async function connectApi(): Promise<DesktopApi> {
  const getNativeApi = (): PythonApi | null => {
    const api = window.pywebview?.api;
    return typeof api?.bootstrap === "function" ? api : null;
  };

  const initialApi = getNativeApi();
  if (initialApi) return desktopApi(initialApi);
  if (import.meta.env.DEV) return (await import("./api/browser-mock")).browserMock();
  await new Promise<void>((resolve, reject) => {
    let finished = false;
    const finish = (ready: boolean) => {
      if (finished) return;
      finished = true;
      window.clearInterval(poll);
      window.clearTimeout(timeout);
      window.removeEventListener("pywebviewready", check);
      if (ready) resolve();
      else reject(new Error(t("noteWindowLoadFailed")));
    };
    const check = () => { if (getNativeApi()) finish(true); };
    const poll = window.setInterval(check, 25);
    // Give cold WebView2 launches the same budget as the native main window.
    // The host still cancels failed auxiliary windows on its shorter deadline.
    const timeout = window.setTimeout(() => finish(getNativeApi() !== null), 30_000);
    window.addEventListener("pywebviewready", check);
    check();
  });
  const readyApi = getNativeApi();
  if (!readyApi) throw new Error(t("noteWindowLoadFailed"));
  return desktopApi(readyApi);
}
