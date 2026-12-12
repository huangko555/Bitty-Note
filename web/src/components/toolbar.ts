import type { AppConfig } from "../types";
import { escapeHtml, icon, type IconName } from "./icons";
import { createDatePicker } from "./date-picker";
import { showError } from "./toast";
import { type DesktopApi } from "../api";
import { type EditorAction, type EditorController } from "../editor/editor";
import { HIGHLIGHT_COLORS, type HighlightColor } from "../editor/highlight";
import { t } from "../i18n";
import type { NoteSession } from "../note-session";

type ToolbarOptions = {
  api: DesktopApi;
  config: AppConfig;
  noteSession: NoteSession;
  getEditor: () => EditorController | null;
  systemFonts: string[];
  applyEditorAppearance: () => void;
};

export function createToolbar({
  api, config, noteSession, getEditor, systemFonts, applyEditorAppearance,
}: ToolbarOptions) {
  const MIN_EDITOR_FONT_SIZE = 12;
  const MAX_EDITOR_FONT_SIZE = 22;
  let editorPreferenceSave: Promise<void> = Promise.resolve();
  let textHighlightColorSave: Promise<void> = Promise.resolve();
  let toolbarInteractionCleanup: (() => void) | null = null;

  function queueEditorPreferenceSave(): void {
    const editorFont = config.editor_font;
    const editorFontSize = config.editor_font_size;
    editorPreferenceSave = editorPreferenceSave
      .catch(() => {})
      .then(() => api.setEditorPreferences(editorFont, editorFontSize))
      .catch(showError);
  }

  function setPreferredTextHighlightColor(color: HighlightColor): void {
    config.text_highlight_color = color;
    updateToolbar();
    textHighlightColorSave = textHighlightColorSave
      .catch(() => {})
      .then(async () => {
        const saved = await api.setTextHighlightColor(color);
        if (config.text_highlight_color === color) {
          config.text_highlight_color = saved;
          updateToolbar();
        }
      })
      .catch(showError);
  }

  const toolbarItems: { action: EditorAction; icon: IconName; title: Parameters<typeof t>[0] }[] = [
    { action: "heading", icon: "heading", title: "heading" },
    { action: "strong", icon: "bold", title: "bold" },
    { action: "em", icon: "italic", title: "italic" },
    { action: "strike", icon: "strikethrough", title: "strikethrough" },
    { action: "highlight", icon: "highlighter", title: "highlight" },
    { action: "bullet", icon: "list", title: "bulletList" },
    { action: "ordered", icon: "listOrdered", title: "orderedList" },
    { action: "task", icon: "squareCheck", title: "taskList" },
  ];

  const highlightColorTitles: Record<HighlightColor, Parameters<typeof t>[0]> = {
    red: "redHighlight",
    yellow: "yellowHighlight",
    blue: "blueHighlight",
    green: "greenHighlight",
  };

  function renderToolbar(toolbar: HTMLElement, onWindowFocusLost: () => void): void {
    let highlightControl: HTMLDivElement | null = null;
    let highlightMenuButton: HTMLButtonElement | null = null;
    let highlightPalette: HTMLDivElement | null = null;
    for (const [index, item] of toolbarItems.entries()) {
      if (index === 5) {
        const separator = document.createElement("span");
        separator.className = "format-toolbar-separator";
        separator.setAttribute("aria-hidden", "true");
        toolbar.append(separator);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.action = item.action;
      button.title = t(item.title);
      button.setAttribute("aria-label", t(item.title));
      button.innerHTML = icon(item.icon);
      button.addEventListener("mousedown", (event) => {
        event.preventDefault();
        if (noteSession.locked) return;
        if (item.action === "highlight") getEditor()?.toggleHighlight(config.text_highlight_color);
        else getEditor()?.run(item.action);
      });
      if (item.action !== "highlight") {
        toolbar.append(button);
        continue;
      }

      button.classList.add("highlight-main-button");
      highlightControl = document.createElement("div");
      highlightControl.className = "highlight-control";
      highlightMenuButton = document.createElement("button");
      highlightMenuButton.type = "button";
      highlightMenuButton.className = "highlight-menu-button";
      highlightMenuButton.title = t("highlightColors");
      highlightMenuButton.setAttribute("aria-label", t("highlightColors"));
      highlightMenuButton.setAttribute("aria-haspopup", "menu");
      highlightMenuButton.setAttribute("aria-expanded", "false");
      highlightMenuButton.innerHTML = icon("chevronUp");
      highlightPalette = document.createElement("div");
      highlightPalette.className = "highlight-color-palette";
      highlightPalette.setAttribute("role", "menu");
      highlightPalette.setAttribute("aria-label", t("highlightColors"));
      for (const color of HIGHLIGHT_COLORS) {
        const swatch = document.createElement("button");
        swatch.type = "button";
        swatch.className = "color-swatch highlight-color-swatch";
        swatch.dataset.highlightColor = color;
        swatch.style.setProperty("--swatch", `var(--text-highlight-${color})`);
        swatch.title = t(highlightColorTitles[color]);
        swatch.setAttribute("aria-label", swatch.title);
        swatch.setAttribute("role", "menuitemradio");
        highlightPalette.append(swatch);
      }
      highlightControl.append(button, highlightMenuButton, highlightPalette);
      toolbar.append(highlightControl);
    }
    if (!highlightControl || !highlightMenuButton || !highlightPalette) {
      throw new Error("Highlight toolbar control was not created");
    }
    const datePicker = createDatePicker({
      toolbar, getEditor, locked: () => noteSession.locked,
      beforeOpen: () => {
        closePopover(false);
        closeHighlightPalette(false);
      },
    });
    const separator = document.createElement("span");
    separator.className = "format-toolbar-separator";
    separator.setAttribute("aria-hidden", "true");
    toolbar.append(separator);
    const settingsButton = document.createElement("button");
    settingsButton.type = "button";
    settingsButton.className = "editor-settings-button";
    settingsButton.title = t("noteAppearance");
    settingsButton.setAttribute("aria-label", t("noteAppearance"));
    settingsButton.setAttribute("aria-expanded", "false");
    settingsButton.innerHTML = icon("settings2");
    toolbar.append(settingsButton);

    const popover = createEditorSettingsPopover();
    toolbar.parentElement!.insertBefore(popover, toolbar);

    const closePopover = (restoreEditorFocus = true) => {
      popover.classList.remove("visible");
      settingsButton.classList.remove("is-active");
      settingsButton.setAttribute("aria-expanded", "false");
      if (restoreEditorFocus) getEditor()?.focus();
    };
    let highlightOpenTimer: number | null = null;
    let highlightCloseTimer: number | null = null;
    const clearHighlightTimers = () => {
      if (highlightOpenTimer !== null) window.clearTimeout(highlightOpenTimer);
      if (highlightCloseTimer !== null) window.clearTimeout(highlightCloseTimer);
      highlightOpenTimer = null;
      highlightCloseTimer = null;
    };
    const closeHighlightPalette = (restoreEditorFocus = true) => {
      clearHighlightTimers();
      const wasVisible = highlightPalette?.classList.contains("visible") ?? false;
      highlightPalette?.classList.remove("visible");
      highlightMenuButton?.classList.remove("is-active");
      highlightMenuButton?.setAttribute("aria-expanded", "false");
      if (wasVisible && restoreEditorFocus) getEditor()?.focus();
    };
    const openHighlightPalette = () => {
      clearHighlightTimers();
      closePopover(false);
      datePicker.close(false);
      highlightPalette?.classList.add("visible");
      highlightMenuButton?.classList.add("is-active");
      highlightMenuButton?.setAttribute("aria-expanded", "true");
      updateToolbar(toolbar);
    };
    highlightControl?.querySelector<HTMLButtonElement>(".highlight-main-button")
      ?.addEventListener("mousedown", () => closeHighlightPalette(false));
    highlightMenuButton?.addEventListener("pointerenter", () => {
      if (highlightPalette?.classList.contains("visible")) return;
      if (highlightOpenTimer !== null) window.clearTimeout(highlightOpenTimer);
      highlightOpenTimer = window.setTimeout(openHighlightPalette, 150);
    });
    highlightMenuButton?.addEventListener("pointerleave", () => {
      if (highlightPalette?.classList.contains("visible")) return;
      if (highlightOpenTimer !== null) window.clearTimeout(highlightOpenTimer);
      highlightOpenTimer = null;
    });
    highlightControl?.addEventListener("pointerenter", () => {
      if (highlightCloseTimer !== null) window.clearTimeout(highlightCloseTimer);
      highlightCloseTimer = null;
    });
    highlightControl?.addEventListener("pointerleave", () => {
      if (highlightOpenTimer !== null) window.clearTimeout(highlightOpenTimer);
      highlightOpenTimer = null;
      highlightCloseTimer = window.setTimeout(() => closeHighlightPalette(false), 250);
    });
    highlightMenuButton?.addEventListener("click", () => {
      if (highlightPalette?.classList.contains("visible")) closeHighlightPalette();
      else openHighlightPalette();
    });
    highlightMenuButton?.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown") return;
      event.preventDefault();
      openHighlightPalette();
      highlightPalette?.querySelector<HTMLButtonElement>("button")?.focus();
    });
    highlightPalette?.querySelectorAll<HTMLButtonElement>(".highlight-color-swatch")
      .forEach((swatch) => {
        swatch.addEventListener("click", () => {
          const color = swatch.dataset.highlightColor as HighlightColor;
          if (!noteSession.locked) {
            setPreferredTextHighlightColor(color);
            getEditor()?.applyHighlight(color);
          }
          closeHighlightPalette();
        });
      });
    settingsButton.addEventListener("click", () => {
      datePicker.close(false);
      const visible = !popover.classList.contains("visible");
      if (visible) closeHighlightPalette(false);
      popover.classList.toggle("visible", visible);
      settingsButton.classList.toggle("is-active", visible);
      settingsButton.setAttribute("aria-expanded", String(visible));
      if (!visible) getEditor()?.focus();
    });
    const onOutsidePress = (event: PointerEvent) => {
      const target = event.target as Node;
      datePicker.outsidePress(target);
      if (
        highlightPalette?.classList.contains("visible")
        && !highlightControl?.contains(target)
      ) {
        closeHighlightPalette();
      }
      if (
        popover.classList.contains("visible")
        && !popover.contains(target)
        && !settingsButton.contains(target)
      ) {
        closePopover();
      }
    };
    const onToolbarKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (datePicker.isOpen()) datePicker.close();
      if (highlightPalette?.classList.contains("visible")) closeHighlightPalette();
      if (popover.classList.contains("visible")) closePopover();
    };
    let dateBlurTimer: number | undefined;
    const cancelDateBlur = () => window.clearTimeout(dateBlurTimer);
    const handleWindowBlur = () => {
      if (datePicker.isOpen()) {
        // WebView2 briefly deactivates and reactivates the same window while
        // invoking an accessible calendar button. Let that focus transfer finish.
        cancelDateBlur();
        dateBlurTimer = window.setTimeout(() => {
          if (!datePicker.isOpen()) return;
          datePicker.close(false);
          onWindowFocusLost();
        }, 50);
        return;
      }
      const hadOpenPopover = popover.classList.contains("visible")
        || (highlightPalette?.classList.contains("visible") ?? false);
      if (!hadOpenPopover) return;
      closePopover(false);
      closeHighlightPalette(false);
      onWindowFocusLost();
    };
    document.addEventListener("pointerdown", onOutsidePress, true);
    document.addEventListener("keydown", onToolbarKeydown);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("focus", cancelDateBlur);
    toolbarInteractionCleanup = () => {
      clearHighlightTimers();
      cancelDateBlur();
      datePicker.destroy();
      popover.remove();
      toolbar.replaceChildren();
      document.removeEventListener("pointerdown", onOutsidePress, true);
      document.removeEventListener("keydown", onToolbarKeydown);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("focus", cancelDateBlur);
    };
    updateToolbar(toolbar);
    updateFontSizeButtons(popover);
  }

  function createEditorSettingsPopover(): HTMLElement {
    const fontOptions = Array.from(new Set([config.editor_font, ...systemFonts]))
      .filter(Boolean)
      .sort((left, right) => left.localeCompare(right, "zh-CN"));
    const popover = document.createElement("section");
    popover.className = "editor-settings-popover";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", t("noteAppearance"));
    popover.innerHTML = `
      <div class="editor-settings-controls">
        <label class="editor-settings-control">
          <span>${t("editorFont")}</span>
          <select class="font-select" data-editor-setting="font">
            ${fontOptions.map((font) => `<option value="${escapeHtml(font)}" ${font === config.editor_font ? "selected" : ""}>${escapeHtml(font)}</option>`).join("")}
          </select>
        </label>
        <div class="editor-settings-control font-size-control">
          <span>${t("zoom")}</span>
          <div class="font-size-stepper">
            <button type="button" class="font-size-step" data-font-size-direction="-1">−</button>
            <output class="font-size-value"></output>
            <button type="button" class="font-size-step" data-font-size-direction="1">+</button>
          </div>
        </div>
        <div class="editor-settings-control color-control">
          <span>${t("headingListColor")}</span>
          <div class="color-presets">
            ${["#456FC4", "#24231F", "#C36B32", "#4F7D5B"].map((color) => `<button type="button" class="color-swatch" data-color="${color}" style="--swatch:${color}" aria-label="${color}"></button>`).join("")}
          </div>
          <label class="hex-color-field"><span>#</span><input data-editor-setting="color" value="${escapeHtml(config.editor_highlight_color.replace(/^#/, ""))}" maxlength="7" inputmode="text" aria-label="${t("customColor")}" /></label>
          <small class="color-error" aria-live="polite"></small>
        </div>
        <label class="toggle-row editor-settings-toggle"><span>${t("headingDivider")}</span><input data-editor-setting="divider" type="checkbox" ${config.heading_divider ? "checked" : ""} /></label>
      </div>`;

    const fontSelect = popover.querySelector<HTMLSelectElement>('[data-editor-setting="font"]')!;
    fontSelect.addEventListener("change", () => {
      config.editor_font = fontSelect.value;
      applyEditorAppearance();
      queueEditorPreferenceSave();
    });
    popover.querySelectorAll<HTMLButtonElement>(".font-size-step").forEach((button) => {
      button.addEventListener("click", () => {
        adjustEditorFontSize(Number(button.dataset.fontSizeDirection) as -1 | 1);
      });
    });

    const colorInput = popover.querySelector<HTMLInputElement>('[data-editor-setting="color"]')!;
    const colorError = popover.querySelector<HTMLElement>(".color-error")!;
    const swatches = popover.querySelectorAll<HTMLButtonElement>(".color-swatch");
    const syncColors = () => {
      swatches.forEach((button) => {
        button.classList.toggle("is-active", button.dataset.color === config.editor_highlight_color);
      });
    };
    const setColor = async (color: string) => {
      const previous = config.editor_highlight_color;
      config.editor_highlight_color = color.toUpperCase();
      colorInput.value = config.editor_highlight_color.slice(1);
      colorInput.classList.remove("is-invalid");
      colorError.textContent = "";
      applyEditorAppearance();
      syncColors();
      try {
        config.editor_highlight_color = await api.setEditorHighlightColor(
          config.editor_highlight_color,
        );
        applyEditorAppearance();
        syncColors();
      } catch (error) {
        config.editor_highlight_color = previous;
        colorInput.value = previous.slice(1);
        applyEditorAppearance();
        syncColors();
        showError(error);
      }
    };
    swatches.forEach((button) => {
      button.addEventListener("click", () => void setColor(button.dataset.color!));
    });
    colorInput.addEventListener("input", () => {
      const value = colorInput.value.trim().replace(/^#+/, "").slice(0, 6);
      if (colorInput.value !== value) colorInput.value = value;
      const valid = /^[0-9a-fA-F]{6}$/.test(value);
      colorInput.classList.toggle("is-invalid", value.length === 6 && !valid);
      colorError.textContent = value.length === 6 && !valid ? t("invalidColor") : "";
      if (valid) void setColor(`#${value}`);
    });
    colorInput.addEventListener("paste", (event) => {
      const pasted = event.clipboardData?.getData("text").trim().replace(/^#+/, "");
      if (!pasted || !/^[0-9a-fA-F]{6}$/.test(pasted)) return;
      event.preventDefault();
      colorInput.value = pasted;
      colorInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const dividerInput = popover.querySelector<HTMLInputElement>(
      '[data-editor-setting="divider"]',
    )!;
    dividerInput.addEventListener("change", async () => {
      const previous = config.heading_divider;
      config.heading_divider = dividerInput.checked;
      applyEditorAppearance();
      try {
        await api.setHeadingDivider(dividerInput.checked);
      } catch (error) {
        config.heading_divider = previous;
        dividerInput.checked = previous;
        applyEditorAppearance();
        showError(error);
      }
    });
    syncColors();
    return popover;
  }

  function adjustEditorFontSize(direction: -1 | 1): void {
    const next = Math.min(
      MAX_EDITOR_FONT_SIZE,
      Math.max(MIN_EDITOR_FONT_SIZE, config.editor_font_size + direction),
    );
    if (next === config.editor_font_size) return;
    config.editor_font_size = next;
    applyEditorAppearance();
    updateFontSizeButtons();
    queueEditorPreferenceSave();
  }

  function updateFontSizeButtons(root: ParentNode = document): void {
    root.querySelectorAll<HTMLButtonElement>(".font-size-step").forEach((button) => {
      const direction = Number(button.dataset.fontSizeDirection);
      const unavailable = direction < 0
        ? config.editor_font_size <= MIN_EDITOR_FONT_SIZE
        : config.editor_font_size >= MAX_EDITOR_FONT_SIZE;
      button.classList.toggle("is-disabled", unavailable);
      button.setAttribute("aria-disabled", String(unavailable));
      button.title = t("fontSize", {
        direction: t(direction < 0 ? "decrease" : "increase"),
        size: config.editor_font_size,
      });
      button.setAttribute("aria-label", button.title);
    });
    root.querySelectorAll<HTMLOutputElement>(".font-size-value").forEach((output) => {
      output.value = String(config.editor_font_size);
    });
  }

  function updateToolbar(root: ParentNode = document): void {
    const active = getEditor()?.activeActions() ?? new Set();
    const highlightState = getEditor()?.highlightState() ?? null;
    const toolbar = root instanceof HTMLElement && root.classList.contains("format-toolbar")
      ? root
      : root.querySelector<HTMLElement>(".format-toolbar");
    toolbar?.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((button) => {
      const action = button.dataset.action as EditorAction;
      if (action === "highlight") {
        const displayedColor = highlightState !== null && highlightState !== "mixed"
          ? highlightState
          : config.text_highlight_color;
        button.dataset.highlightColor = displayedColor;
        button.classList.toggle(
          "is-active",
          highlightState !== null && highlightState !== "mixed",
        );
        return;
      }
      button.classList.toggle("is-active", active.has(action));
    });
    toolbar?.querySelectorAll<HTMLButtonElement>(".highlight-color-swatch").forEach((swatch) => {
      const selected = swatch.dataset.highlightColor === config.text_highlight_color;
      swatch.classList.toggle("is-active", selected);
      swatch.setAttribute("aria-checked", String(selected));
    });
  }


  function destroy() {
    toolbarInteractionCleanup?.();
    toolbarInteractionCleanup = null;
  }

  function flush() {
    return Promise.all([editorPreferenceSave, textHighlightColorSave]);
  }

  return { renderToolbar, updateToolbar, updateFontSizeButtons, destroy, flush };
}
