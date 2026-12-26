import type { AppConfig, NoteBackground, NoteSummary } from "../types";
import type { noteActions } from "../pages/note-actions";
import { escapeHtml, icon } from "./icons";
import { showError, showToast, errorMessage } from "./toast";
import { type DesktopApi, type WindowInteractionRegion } from "../api";
import { t } from "../i18n";
import type { NoteSession } from "../note-session";
import { isPointerInsideElement, shouldBeginTitleBarDrag } from "../pointer-boundary";
import { prepareForWindowMinimize, syncPinButtons } from "../window-controls";
import { clearRenameFailure, showRenameFailure } from "../rename-feedback";
import { NOTE_BACKGROUND_OPTIONS, noteBackground, noteListTitle } from "../pages/common";

type TitleBarOptions = {
  api: DesktopApi;
  config: AppConfig;
  actions: ReturnType<typeof noteActions>;
  noteSession: NoteSession;
  windowRole: "main" | "note";
  initialNotes: NoteSummary[];
  beginWindowInteraction: (event: PointerEvent, region: WindowInteractionRegion) => void;
  setCurrentNoteBackground: (shell: HTMLElement, background: NoteBackground) => void;
  quickCreateNote: () => Promise<void>;
  saveNow: () => Promise<boolean>;
  closeApplication: () => Promise<void>;
  updateNeedsAttention: () => boolean;
  reportUpdateReady: (ready: boolean) => void;
  reportCurrentUpdateReadiness: () => void;
};

export function createTitleBar({
  api, config, actions, noteSession, windowRole, initialNotes: notes, beginWindowInteraction,
  setCurrentNoteBackground, quickCreateNote, saveNow, closeApplication, updateNeedsAttention,
  reportUpdateReady, reportCurrentUpdateReadiness,
}: TitleBarOptions) {
  let noteWindowMenuCleanup: (() => void) | null = null;
  let noteWindowMenuRefreshRequest = 0;
  let beginTitleRename: (() => void) | null = null;
  let pinRequest = 0;
  let togglingPin = false;

  async function updatePin(action: "sync" | "toggle"): Promise<void> {
    if (togglingPin) return;
    const request = ++pinRequest;
    togglingPin = action === "toggle";
    try {
      // Windows can change the native flag without a WebView focus event.
      const current = await api.getAlwaysOnTop();
      if (request !== pinRequest) return;
      config.always_on_top = current;
      if (action === "toggle") {
        await api.setAlwaysOnTop(!current);
        config.always_on_top = !current;
      }
    } catch (error) {
      if (request === pinRequest) showError(error);
    } finally {
      if (request === pinRequest) {
        togglingPin = false;
        syncPinButtons(document, config.always_on_top);
      }
    }
  }

  function titleBar(
    title: string,
    back: (() => void) | null,
    showUpdateOnBack = true,
    onRename: ((requestedName: string) => Promise<string | null>) | null = null,
  ): HTMLElement {
    const bar = document.createElement("header");
    bar.className = "title-bar";
    beginTitleRename = null;
    const isNoteWindow = windowRole === "note";
    if (isNoteWindow) bar.classList.add("note-title-bar");
    const backUpdateClass = showUpdateOnBack
      ? ` update-indicator ${updateNeedsAttention() ? "has-update" : ""}`
      : "";
    const backUpdateDot = showUpdateOnBack
      ? '<span class="update-dot" aria-hidden="true"></span>'
      : "";
    bar.innerHTML = `
      <div class="title-left">
        ${isNoteWindow
          ? `<button id="window-pin-button" class="window-button no-drag" data-action="pin">
               <span class="pin-symbol">${icon("pin")}</span>
               <span class="unpin-symbol">${icon("pinOff")}</span>
             </button>
             <button id="note-menu-button" class="window-button no-drag note-menu-button" data-action="note-menu" aria-label="${t("moreActions")}" aria-haspopup="menu" aria-expanded="false">${icon("more")}</button>`
          : back
            ? `<button class="window-button no-drag${backUpdateClass}" data-action="back" aria-label="${t("back")}">${icon("back")}${backUpdateDot}</button>`
            : '<span class="app-mark">Bitty</span>'}
      </div>
      <div class="window-title"${onRename ? "" : ` title="${escapeHtml(title)}"`}>
        <span class="window-title-text">${escapeHtml(title)}</span>
      </div>
      <div class="window-actions">
        ${isNoteWindow
          ? `<button class="window-button no-drag" data-action="minimize" aria-label="${t("minimize")}">${icon("minimize")}</button>`
          : ""}
        <button id="window-close-button" class="window-button no-drag" data-action="close"
          aria-label="${t(isNoteWindow ? "closeNoteWindow" : "close")}"
          ${isNoteWindow ? 'aria-keyshortcuts="Control+W"' : ""}>${icon("close")}</button>
      </div>`;
    if (!isNoteWindow && back) {
      bar.querySelector('[data-action="back"]')?.addEventListener("click", back);
    }
    bar.querySelector<HTMLButtonElement>('[data-action="note-menu"]')
      ?.addEventListener("click", (event) => {
        event.stopPropagation();
        showNoteWindowMenu(
          bar,
          event.currentTarget as HTMLButtonElement,
          event.detail > 0,
        );
      });
    if (isNoteWindow) {
      bar.addEventListener("contextmenu", (event) => {
        if (event.target instanceof Element && event.target.closest(".title-rename-input")) return;
        event.preventDefault();
        event.stopPropagation();
        const button = bar.querySelector<HTMLButtonElement>('[data-action="note-menu"]');
        if (button && button.getAttribute("aria-expanded") !== "true") {
          showNoteWindowMenu(bar, button, true);
        }
      });
    }
    bar.querySelector('[data-action="close"]')?.addEventListener("click", () => {
      void closeApplication();
    });
    const titleContainer = bar.querySelector<HTMLElement>(".window-title");
    const titleText = bar.querySelector<HTMLElement>(".window-title-text");
    if (onRename && titleText) {
      titleContainer?.classList.add("is-renamable");
      titleText.classList.add("is-renamable");
      titleText.title = t("doubleClickRename");
      const beginRename = () => {
        if (!titleText.isConnected) return;
        reportUpdateReady(false);
        const input = document.createElement("input");
        input.className = "title-rename-input no-drag";
        input.type = "text";
        input.maxLength = 100;
        input.value = titleText.textContent?.replace(/\.md$/i, "") ?? "";
        input.setAttribute("aria-label", t("noteName"));
        let committing = false;
        let outsidePointerDown: ((event: PointerEvent) => void) | null = null;
        let windowBlur: (() => void) | null = null;
        const stopWatchingOutside = () => {
          if (outsidePointerDown) document.removeEventListener("pointerdown", outsidePointerDown, true);
          if (windowBlur) window.removeEventListener("blur", windowBlur);
          outsidePointerDown = null;
          windowBlur = null;
        };
        const cancel = () => {
          stopWatchingOutside();
          if (input.isConnected) input.replaceWith(titleText);
          bar.classList.remove("is-renaming");
          reportCurrentUpdateReadiness();
        };
        const commit = async () => {
          if (committing) return;
          committing = true;
          input.disabled = true;
          try {
            const renamedName = await onRename(input.value);
            if (renamedName === null) {
              cancel();
              return;
            }
            titleText.textContent = renamedName;
            stopWatchingOutside();
            input.replaceWith(titleText);
            bar.classList.remove("is-renaming");
            reportCurrentUpdateReadiness();
          } catch (error) {
            committing = false;
            showRenameFailure(input, errorMessage(error), "below-title", (message, placement) => {
              showToast(message, "warning", placement);
            });
          }
        };
        input.addEventListener("input", () => {
          clearRenameFailure(input);
        });
        input.addEventListener("keydown", (event) => {
          if (event.isComposing || event.keyCode === 229 || event.repeat) return;
          if (event.key === "Enter") {
            event.preventDefault();
            void commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
        });
        bar.classList.add("is-renaming");
        titleText.replaceWith(input);
        outsidePointerDown = (event) => {
          if (isPointerInsideElement(input, event)) return;
          void commit();
        };
        windowBlur = () => void commit();
        document.addEventListener("pointerdown", outsidePointerDown, true);
        window.addEventListener("blur", windowBlur);
        input.focus();
        input.select();
      };
      beginTitleRename = beginRename;
      let previousTitleClick: { time: number; x: number; y: number } | null = null;
      titleContainer?.addEventListener("click", (event) => {
        if (event.button !== 0) return;
        const previous = previousTitleClick;
        previousTitleClick = { time: event.timeStamp, x: event.clientX, y: event.clientY };
        if (!previous) return;
        if (event.timeStamp - previous.time > 500) return;
        if (Math.hypot(event.clientX - previous.x, event.clientY - previous.y) > 6) return;
        previousTitleClick = null;
        event.preventDefault();
        event.stopPropagation();
        beginRename();
      });
    }
    const pinButton = bar.querySelector<HTMLButtonElement>('[data-action="pin"]');
    if (pinButton) syncPinButtons(bar, config.always_on_top);
    pinButton?.addEventListener("click", (event) => {
      // Pointer clicks must not keep the quiet title bar visible after leaving it.
      if (event.detail > 0) pinButton.blur();
      void updatePin("toggle");
    });
    const minimizeButton = bar.querySelector<HTMLButtonElement>('[data-action="minimize"]');
    minimizeButton?.addEventListener("click", () => {
      prepareForWindowMinimize(minimizeButton);
      void api.minimizeWindow();
    });
    bar.addEventListener("pointerdown", (event) => {
      const renameInput = bar.querySelector<HTMLInputElement>(".title-rename-input");
      if (!shouldBeginTitleBarDrag(event, renameInput)) return;
      const pointerId = event.pointerId;
      const startX = event.clientX;
      const startY = event.clientY;
      const stopWaiting = () => {
        bar.removeEventListener("pointermove", onPointerMove);
        bar.removeEventListener("pointerup", stopWaiting);
        bar.removeEventListener("pointercancel", stopWaiting);
      };
      const onPointerMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 3) return;
        stopWaiting();
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        beginWindowInteraction(moveEvent, "caption");
      };
      bar.addEventListener("pointermove", onPointerMove);
      bar.addEventListener("pointerup", stopWaiting);
      bar.addEventListener("pointercancel", stopWaiting);
    });
    return bar;
  }

  function showNoteWindowMenu(
    bar: HTMLElement,
    button: HTMLButtonElement,
    releasePointerFocusOnClose = false,
  ): void {
    const wasOpen = button.getAttribute("aria-expanded") === "true";
    noteWindowMenuCleanup?.();
    if (wasOpen) {
      if (releasePointerFocusOnClose) button.blur();
      return;
    }
    if (!noteSession.note) return;

    const shell = bar.parentElement;
    if (!shell) return;
    const menu = document.createElement("section");
    menu.className = "note-window-menu no-drag";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", t("moreActions"));

    const colors = document.createElement("div");
    colors.className = "note-window-menu-colors";
    colors.setAttribute("role", "group");
    colors.setAttribute("aria-label", t("noteBackground"));
    for (const option of NOTE_BACKGROUND_OPTIONS) {
      const swatch = document.createElement("button");
      swatch.type = "button";
      swatch.className = "note-background-option";
      swatch.dataset.background = option.value;
      swatch.setAttribute("aria-label", t(option.label));
      swatch.title = t(option.label);
      swatch.setAttribute("role", "menuitemradio");
      swatch.setAttribute("aria-checked", String(noteSession.note.background === option.value));
      swatch.innerHTML = icon("check");
      swatch.addEventListener("click", () => {
        setCurrentNoteBackground(shell, option.value);
        for (const other of colors.querySelectorAll<HTMLButtonElement>("button")) {
          other.setAttribute("aria-checked", String(other === swatch));
        }
      });
      colors.append(swatch);
    }

    const menuActions = document.createElement("div");
    menuActions.className = "note-window-menu-actions";
    menuActions.setAttribute("role", "group");
    menuActions.setAttribute("aria-label", t("noteActionsHeading"));
    menuActions.innerHTML = `
      <button type="button" role="menuitem" id="note-rename-button" data-action="rename" aria-keyshortcuts="F2">${icon("pencil")}<span>${t("renameCurrentNote")}</span><kbd aria-hidden="true">F2</kbd></button>
      <button type="button" role="menuitem" id="note-save-as-button" data-action="save-as">${icon("savePlus")}<span>${t("saveAs")}</span></button>
      <button type="button" role="menuitem" data-action="copy-path">${icon("copy")}<span>${t("copyFilePath")}</span></button>`;
    const separator = document.createElement("div");
    separator.className = "note-window-menu-separator";
    separator.setAttribute("role", "separator");
    const noteSection = document.createElement("div");
    noteSection.className = "note-window-menu-note-section";
    noteSection.setAttribute("role", "group");
    noteSection.setAttribute("aria-label", t("openNotes"));
    noteSection.innerHTML = `
      <div class="note-window-menu-note-heading">
        <span>${t("openNotes")}</span>
        <button type="button" role="menuitem" data-action="create-note">${icon("plus")}<span>${t("newNoteShort")}</span></button>
      </div>
      <div class="note-window-menu-note-list"></div>
      <button class="note-window-menu-view-all" type="button" role="menuitem" data-action="show-note-list">${icon("home")}<span>${t("openNoteHome")}</span></button>`;
    const quickNoteList = noteSection.querySelector<HTMLElement>(".note-window-menu-note-list")!;
    quickNoteList.after(separator.cloneNode());
    const renderQuickNotes = () => {
      quickNoteList.replaceChildren();
      const quickNotes = notes
        .filter((note) => note.name.toLocaleLowerCase() !== noteSession.note?.name.toLocaleLowerCase())
        .slice(0, 5);
      if (quickNotes.length === 0) {
        const empty = document.createElement("div");
        empty.className = "note-window-menu-note-empty";
        empty.textContent = t("noOtherNotes");
        quickNoteList.append(empty);
        return;
      }
      for (const note of quickNotes) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "note-window-menu-note-item";
        item.dataset.noteName = note.name;
        item.setAttribute("role", "menuitem");
        const title = noteListTitle(note.name);
        const switchLabel = t("switchTo", { name: note.name });
        const preview = [title.hint, note.preview || t("emptyNote")].filter(Boolean).join("\n");
        item.title = `${switchLabel}\n${preview}`;
        item.setAttribute("aria-label", switchLabel);
        item.setAttribute("aria-description", preview);
        const background = noteBackground(note.background);
        const backgroundAttribute = background === "default" ? "" : ` data-note-background="${background}"`;
        const indicator = note.pinned
          ? `<span class="note-window-menu-note-pin"${backgroundAttribute}>${icon("pin")}</span>`
          : `<span class="note-window-menu-note-color"${backgroundAttribute} aria-hidden="true"></span>`;
        item.innerHTML = `
          ${indicator}
          <span class="note-window-menu-note-title">${title.html}</span>`;
        const row = document.createElement("div");
        row.className = "quick-note-row";
        const separate = document.createElement("button");
        separate.type = "button";
        separate.dataset.noteName = note.name;
        separate.className = "quick-note-separate";
        separate.setAttribute("role", "menuitem");
        separate.title = t("openSeparate", { name: note.name });
        separate.setAttribute("aria-label", separate.title);
        separate.innerHTML = icon("external");
        row.append(item, separate);
        quickNoteList.append(row);
      }
    };
    renderQuickNotes();
    menu.append(colors, menuActions, separator, noteSection);
    shell.append(menu);
    button.classList.add("is-active");
    button.setAttribute("aria-expanded", "true");

    let cleanup: (() => void) | null = null;
    const close = (restoreFocus = false) => {
      menu.remove();
      button.classList.remove("is-active");
      button.setAttribute("aria-expanded", "false");
      document.removeEventListener("pointerdown", onOutsidePress, true);
      document.removeEventListener("keydown", onKeydown);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("resize", onBlur);
      if (restoreFocus && button.isConnected) button.focus({ preventScroll: true });
      if (noteWindowMenuCleanup === cleanup) noteWindowMenuCleanup = null;
    };
    const onOutsidePress = (event: PointerEvent) => {
      if (event.target instanceof Node && (menu.contains(event.target) || button.contains(event.target))) {
        return;
      }
      close();
    };
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close(true);
    };
    const onBlur = () => close();
    cleanup = () => close();
    noteWindowMenuCleanup = cleanup;
    document.addEventListener("pointerdown", onOutsidePress, true);
    document.addEventListener("keydown", onKeydown);
    window.addEventListener("blur", onBlur);
    window.addEventListener("resize", onBlur);

    quickNoteList.addEventListener("click", async (event) => {
      const item = event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>("button[data-note-name]")
        : null;
      const noteName = item?.dataset.noteName;
      if (!noteName || !quickNoteList.contains(item)) return;
      close();
      try {
        if (item?.classList.contains("quick-note-separate")) {
          if (await saveNow()) await api.openNoteWindow(noteName);
        } else {
          await actions.switchTo(noteName);
        }
      } catch (error) {
        showError(error);
      }
    });
    noteSection.querySelector('[data-action="create-note"]')?.addEventListener("click", () => {
      close();
      void quickCreateNote();
    });
    menuActions.querySelector('[data-action="save-as"]')?.addEventListener("click", () => {
      close();
      actions.saveAs();
    });
    menuActions.querySelector('[data-action="copy-path"]')?.addEventListener("click", async () => {
      close();
      const name = noteSession.note?.name;
      if (!name) return;
      try {
        await navigator.clipboard.writeText(config.save_dir.replace(/[\\/]+$/, "") + "\\" + name);
        showToast(t("pathCopied"));
      } catch (error) {
        showError(error);
      }
    });
    menuActions.querySelector('[data-action="rename"]')?.addEventListener("click", () => {
      close();
      beginTitleRename?.();
    });
    noteSection.querySelector('[data-action="show-note-list"]')?.addEventListener("click", async () => {
      close();
      try {
        if (!(await saveNow())) return;
        await api.showMainWindow();
      } catch (error) {
        showError(error);
      }
    });
    const refreshRequest = ++noteWindowMenuRefreshRequest;
    void api.listQuickNotes(noteSession.note.name)
      .then((refreshedNotes) => {
        if (refreshRequest !== noteWindowMenuRefreshRequest) return;
        const unchanged = JSON.stringify(notes) === JSON.stringify(refreshedNotes);
        notes = refreshedNotes;
        if (!menu.isConnected || unchanged) return;
        const active = document.activeElement;
        const focused = active instanceof HTMLButtonElement && quickNoteList.contains(active)
          ? active : null;
        renderQuickNotes();
        if (focused) {
          const same = [...quickNoteList.querySelectorAll<HTMLButtonElement>("button")].find(
            (item) => item.dataset.noteName === focused.dataset.noteName && item.className === focused.className,
          );
          (same ?? button).focus({ preventScroll: true });
        }
      })
      .catch((error: unknown) => {
        if (menu.isConnected) showError(error);
      });
    colors.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
  }

  return {
    titleBar, syncPin: () => updatePin("sync"),
    closeMenu: () => noteWindowMenuCleanup?.(), rename: () => beginTitleRename?.(),
  };
}
