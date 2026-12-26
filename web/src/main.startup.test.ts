import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DesktopApi } from "./api";
import type { BootstrapData, NoteSummary, OpenedNote } from "./types";

const { connectApi } = vi.hoisted(() => ({
  connectApi: vi.fn(),
}));

vi.mock("./api", () => ({ connectApi }));

const note: OpenedNote = {
  name: "Startup.md",
  content: "启动内容",
  revision: "revision-1",
  has_bom: false,
  newline: "\n",
  background: "sky",
};

const bootstrap: BootstrapData = {
  config: {
    save_dir: "C:\\Notes",
    language: "zh-CN",
    autostart: false,
    always_on_top: false,
    window_x: null,
    window_y: null,
    window_width: 350,
    window_height: 530,
    note_window_sizes: {},
    editor_font: "DengXian",
    editor_font_size: 14,
    heading_divider: true,
    editor_highlight_color: "#456FC4",
    text_highlight_color: "green",
    auto_update: true,
    last_update_check_ms: null,
    available_version: null,
    downloaded_update_version: null,
    pending_update_version: null,
    automatic_update_error_version: null,
  },
  notes: [],
  system_fonts: [],
  app_version: "1.4.0",
  update_state: { status: "idle", available_version: null, auto_update: true },
  update_result: null,
  window_role: "note",
  initial_note: note.name,
};

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

describe("startup chrome visibility", () => {
  beforeEach(() => {
    vi.resetModules();
    document.body.innerHTML = '<div id="app"></div>';
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.spyOn(window, "setInterval").mockReturnValue(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    connectApi.mockReset();
    document.body.replaceChildren();
    document.documentElement.className = "";
  });

  it("keeps startup chrome hidden without focusing the restored editor", async () => {
    const staleMenuNotes: NoteSummary[] = [
      { name: note.name, preview: "当前便签", modified_ms: 2, background: "sky" },
      { name: "Before rename.md", preview: "旧列表内容", modified_ms: 1 },
    ];
    const refreshedMenuNotes: NoteSummary[] = [
      { name: note.name, preview: "当前便签", modified_ms: 8, background: "sky" },
      { name: "Pinned.md", preview: "置顶且有颜色", modified_ms: 7, pinned: true, background: "mint" },
      { name: "Colored.md", preview: "仅设置了颜色", modified_ms: 6, background: "sky" },
      { name: "Plain.md", preview: "默认样式", modified_ms: 5, background: "default" },
      { name: "AGENTS.md", preview: "第四条", modified_ms: 4 },
      { name: "Fifth.md", preview: "第五条", modified_ms: 3 },
      { name: "Hidden.md", preview: "超过五条后隐藏", modified_ms: 2 },
    ];
    const showMainWindow = vi.fn().mockResolvedValue(undefined);
    const createdNote = { ...note, name: "Created.md", revision: "created-revision" };
    const createNote = vi.fn().mockResolvedValue(createdNote);
    const openNoteWindow = vi.fn().mockResolvedValue("opened");
    const listNotes = vi.fn().mockResolvedValue(refreshedMenuNotes);
    const saveNote = vi.fn().mockResolvedValue({
      status: "saved",
      revision: "revision-2",
      external_content: null,
      has_bom: false,
      newline: "\n",
    });
    const api = {
      bootstrap: vi.fn().mockResolvedValue({ ...bootstrap, notes: staleMenuNotes }),
      getAlwaysOnTop: vi.fn().mockResolvedValue(false),
      acquireNote: vi.fn().mockResolvedValue(true),
      openNote: vi.fn().mockResolvedValue(note),
      listQuickNotes: listNotes,
      createNote,
      openNoteWindow,
      showMainWindow,
      saveNote,
      setTextHighlightColor: vi.fn(async (color) => color),
      checkUpdate: vi.fn().mockResolvedValue(bootstrap.update_state),
      windowReady: vi.fn().mockResolvedValue(undefined),
    } as unknown as DesktopApi;
    connectApi.mockResolvedValue(api);

    const { startup } = await import("./main");
    await startup;
    expect(document.querySelector(".ProseMirror")).not.toBeNull();
    await vi.waitFor(() => expect(api.windowReady).toHaveBeenCalledOnce());
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    expect(document.activeElement?.classList.contains("ProseMirror")).toBe(false);

    const pin = document.querySelector<HTMLButtonElement>('[data-action="pin"]')!;
    const toolbar = document.querySelector<HTMLElement>(".format-toolbar")!;
    const highlight = toolbar.querySelector<HTMLButtonElement>('[data-action="highlight"]');
    expect(highlight).not.toBeNull();
    expect(highlight?.closest(".highlight-control")?.previousElementSibling?.getAttribute("data-action"))
      .toBe("strike");
    expect(highlight?.closest(".highlight-control")?.nextElementSibling?.classList.contains("format-toolbar-separator"))
      .toBe(true);
    expect(toolbar.querySelectorAll<HTMLButtonElement>(".highlight-color-swatch"))
      .toHaveLength(4);
    expect(toolbar.querySelector<HTMLButtonElement>(".highlight-menu-button")?.getAttribute("aria-expanded"))
      .toBe("false");
    expect(toolbar.querySelector(".highlight-menu-button path")?.getAttribute("d"))
      .toBe("m18 15-6-6-6 6");
    expect.soft(toolbar.classList.contains("visible")).toBe(false);

    const shell = document.querySelector<HTMLElement>(".app-shell")!;
    expect(shell.dataset.noteBackground).toBe("sky");
    expect(document.querySelector('[data-action="note-background"]')).toBeNull();
    expect(document.querySelector(".note-background-picker")).toBeNull();

    const title = document.querySelector<HTMLElement>(".window-title")!;
    title.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    title.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    const renameInput = document.querySelector<HTMLInputElement>(".title-rename-input")!;
    expect(renameInput).not.toBeNull();
    expect(document.querySelector(".note-background-picker")).toBeNull();

    renameInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".title-rename-input")).toBeNull();

    const appearanceButton = toolbar.querySelector<HTMLButtonElement>(
      ".editor-settings-button",
    )!;
    appearanceButton.click();
    const appearancePopover = document.querySelector<HTMLElement>(
      ".editor-settings-popover",
    )!;
    expect(appearancePopover.classList.contains("visible")).toBe(true);
    expect(appearancePopover.querySelector('[data-editor-setting="note-background"]')).toBeNull();
    appearanceButton.click();

    expect(document.querySelector(".title-pin-indicator")).toBeNull();
    expect(document.querySelector('[data-action="quick-create"]')).toBeNull();
    const titleActions = (side: string) => Array.from(
      document.querySelectorAll<HTMLButtonElement>(`.title-bar .${side} button`), button => button.dataset.action);
    expect(titleActions("title-left")).toEqual(["pin", "note-menu"]);
    expect(titleActions("window-actions")).toEqual(["minimize", "close"]);
    const closeButton = document.querySelector("#window-close-button")!;
    expect(closeButton.getAttribute("aria-label")).toBe("关闭便签窗口");
    expect(closeButton.getAttribute("aria-keyshortcuts")).toBe("Control+W");
    const noteMenuButton = document.querySelector<HTMLButtonElement>('[data-action="note-menu"]')!;
    noteMenuButton.click();
    await vi.waitFor(() => expect(listNotes).toHaveBeenCalledOnce());
    const noteMenu = document.querySelector<HTMLElement>(".note-window-menu")!;
    expect(noteMenu).not.toBeNull();
    const palette = noteMenu.querySelector(".note-window-menu-colors")!;
    const selectedColor = () => palette.querySelector('[aria-checked="true"]')?.getAttribute("aria-label");
    expect(palette.getAttribute("aria-label")).toBe("背景颜色");
    expect(selectedColor()).toBe("天蓝");
    expect(noteMenu.querySelector(".note-window-menu-actions")?.getAttribute("aria-label")).toBe("便签操作");
    expect(Array.from(noteMenu.querySelectorAll<HTMLElement>(".note-window-menu-actions > button"),
      (button) => button.dataset.action)).toEqual(["rename", "save-as", "copy-path"]);
    expect(noteMenu.querySelectorAll(".note-window-menu-colors .note-background-option"))
      .toHaveLength(8);
    expect(noteMenu.querySelector(".note-window-menu-note-heading > span")?.textContent)
      .toBe("快速打开");
    expect(noteMenu.querySelector('[data-action="create-note"]')?.textContent).toContain("新建");
    expect(noteMenu.querySelector('[data-action="rename"]')?.textContent)
      .toContain("重命名此便签");
    expect(noteMenu.querySelector('[data-action="show-note-list"]')?.textContent)
      .toContain("打开便签主页");
    expect(noteMenu.querySelector('[data-action="close-note"]')).toBeNull();
    const quickNotes = noteMenu.querySelectorAll<HTMLElement>(".note-window-menu-note-item");
    expect(quickNotes).toHaveLength(5);
    expect(noteMenu.querySelectorAll(".agent-guide-badge")).toHaveLength(1);
    expect(quickNotes[3]!.getAttribute("aria-label")).toContain("AGENTS.md");
    expect(quickNotes[3]!.getAttribute("aria-description")).toContain("待办按项目分组");
    expect(quickNotes[3]!.getAttribute("aria-description")).toContain("第四条");
    expect(quickNotes[3]!.querySelector(".agent-guide-badge svg")).not.toBeNull();
    expect(quickNotes[3]!.dataset.noteName).toBe("AGENTS.md");
    const { icon } = await import("./components/icons");
    expect(noteMenu.querySelector('[data-action="save-as"] svg')!.innerHTML).toBe(
      new DOMParser().parseFromString(icon("savePlus"), "text/html").querySelector("svg")!.innerHTML);
    expect(noteMenu.querySelector('[data-action="copy-path"] svg')!.innerHTML).toBe(
      new DOMParser().parseFromString(icon("copy"), "text/html").querySelector("svg")!.innerHTML);
    expect(quickNotes[0]!.title).toContain("置顶且有颜色");
    expect(quickNotes[0]!.textContent).not.toContain("置顶且有颜色");
    expect(noteMenu.textContent).not.toContain("Startup");
    expect(noteMenu.textContent).not.toContain("Before rename");
    expect(noteMenu.textContent).not.toContain("Hidden");
    expect(quickNotes[0]!.querySelector(".note-window-menu-note-pin")?.getAttribute("data-note-background"))
      .toBe("mint");
    expect(quickNotes[0]!.querySelector(".note-window-menu-note-color")).toBeNull();
    expect(quickNotes[1]!.querySelector(".note-window-menu-note-color")?.getAttribute("data-note-background"))
      .toBe("sky");
    const defaultMarker = quickNotes[2]!.querySelector(".note-window-menu-note-color")!;
    expect(defaultMarker.hasAttribute("data-note-background")).toBe(false);
    noteMenu.querySelector<HTMLButtonElement>('[data-background="mint"]')!.click();
    expect(shell.dataset.noteBackground).toBe("mint");
    expect(selectedColor()).toBe("薄荷");
    await vi.waitFor(() => expect(saveNote).toHaveBeenCalled());
    expect(saveNote.mock.calls.at(-1)?.[0].background).toBe("mint");
    expect(document.querySelector(".note-window-menu")).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".note-window-menu")).toBeNull();

    noteMenuButton.click();
    await vi.waitFor(() => expect(listNotes).toHaveBeenCalledTimes(2));
    expect(document.querySelector(".note-window-menu")).not.toBeNull();
    noteMenuButton.focus();
    noteMenuButton.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    expect(document.querySelector(".note-window-menu")).toBeNull();
    expect(document.activeElement).not.toBe(noteMenuButton);

    noteMenuButton.click();
    document.querySelectorAll<HTMLButtonElement>(".quick-note-separate")[0]!.click();
    await vi.waitFor(() => expect(openNoteWindow).toHaveBeenCalledWith("Pinned.md"));

    noteMenuButton.click();
    document.querySelector<HTMLButtonElement>('[data-action="show-note-list"]')!.click();
    await vi.waitFor(() => expect(showMainWindow).toHaveBeenCalledOnce());

    const colorMenu = toolbar.querySelector<HTMLButtonElement>(".highlight-menu-button")!;
    const colorPalette = toolbar.querySelector<HTMLElement>(".highlight-color-palette")!;
    colorMenu.click();
    expect(colorPalette.classList.contains("visible")).toBe(true);
    toolbar.querySelector<HTMLButtonElement>('[data-highlight-color="red"].highlight-color-swatch')!
      .click();
    await vi.waitFor(() => {
      expect(api.setTextHighlightColor).toHaveBeenCalledWith("red");
    });
    expect(colorPalette.classList.contains("visible")).toBe(false);
    expect(highlight?.dataset.highlightColor).toBe("red");

    noteMenuButton.click();
    document.querySelector<HTMLButtonElement>('[data-action="create-note"]')!.click();
    await vi.waitFor(() => expect(createNote).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(openNoteWindow).toHaveBeenCalledWith(createdNote.name, true));
    expect(document.querySelector(".note-window-menu")).toBeNull();

    pin.focus();
    window.dispatchEvent(new Event("focus"));

    expect.soft(document.activeElement).not.toBe(pin);
  }, 10_000);

  it("keeps the main window on the note list instead of reopening the last note", async () => {
    const openNote = vi.fn();
    const api = {
      bootstrap: vi.fn().mockResolvedValue({
        ...bootstrap,
        config: { ...bootstrap.config, last_note: note.name },
        notes: [{ name: note.name, preview: "", modified_ms: 1 }],
        window_role: "main",
        initial_note: null,
      }),
      listNotes: vi.fn().mockResolvedValue([
        { name: note.name, preview: "", modified_ms: 1 },
      ]),
      openNote,
      checkUpdate: vi.fn().mockResolvedValue(bootstrap.update_state),
      windowReady: vi.fn().mockResolvedValue(undefined),
    } as unknown as DesktopApi;
    connectApi.mockResolvedValue(api);

    const { startup } = await import("./main");
    await startup;
    await vi.waitFor(() => expect(document.querySelector(".home-page")).not.toBeNull());

    expect(openNote).not.toHaveBeenCalled();
    expect(document.querySelector('[data-action="close"]')).not.toBeNull();
    expect(document.querySelector('[data-action="minimize"]')).toBeNull();
    expect(document.querySelector('[data-action="pin"]')).toBeNull();
  });

  it("closes an auxiliary window that starts without a note instead of leaving a blank surface", async () => {
    const closeWindow = vi.fn().mockResolvedValue(undefined);
    const api = {
      bootstrap: vi.fn().mockResolvedValue({
        ...bootstrap,
        window_role: "note",
        initial_note: null,
      }),
      getAlwaysOnTop: vi.fn().mockResolvedValue(false),
      closeWindow,
    } as unknown as DesktopApi;
    connectApi.mockResolvedValue(api);

    const { startup } = await import("./main");
    await startup;

    await vi.waitFor(() => expect(closeWindow).toHaveBeenCalledOnce());
    expect(document.querySelector(".fatal-error")?.textContent).toContain("启动");
  });

  it("renders the requested startup payload without reopening it through separate RPCs", async () => {
    const acquireNote = vi.fn();
    const openNote = vi.fn();
    const windowReady = vi.fn().mockResolvedValue(undefined);
    const api = {
      bootstrap: vi.fn().mockResolvedValue({ ...bootstrap, initial_note_data: note }),
      acquireNote,
      openNote,
      setUpdateReady: vi.fn().mockResolvedValue(undefined),
      windowReady,
    } as unknown as DesktopApi;
    connectApi.mockResolvedValue(api);
    const { startup } = await import("./main");
    await startup;
    await vi.waitFor(() => expect(windowReady).toHaveBeenCalledWith(note.name));
    expect(document.querySelector(".ProseMirror")?.textContent).toBe(note.content);
    expect(acquireNote).not.toHaveBeenCalled();
    expect(openNote).not.toHaveBeenCalled();
  });

  it("reports bootstrap failure immediately without ever marking the window ready", async () => {
    const windowFailed = vi.fn().mockResolvedValue(undefined);
    const windowReady = vi.fn();
    connectApi.mockResolvedValue({
      bootstrap: vi.fn().mockRejectedValue(new Error("fixture failure")),
      windowFailed,
      windowReady,
    } as unknown as DesktopApi);
    const { startup } = await import("./main");
    await startup;
    await vi.waitFor(() => expect(windowFailed).toHaveBeenCalledOnce());
    expect(windowReady).not.toHaveBeenCalled();
  });

  it("rejects startup data for another note before displaying an editor", async () => {
    const windowFailed = vi.fn().mockResolvedValue(undefined);
    const windowReady = vi.fn();
    connectApi.mockResolvedValue({
      bootstrap: vi.fn().mockResolvedValue({ ...bootstrap, initial_note_data: { ...note, name: "Wrong.md" } }),
      windowFailed,
      windowReady,
    } as unknown as DesktopApi);
    const { startup } = await import("./main");
    await startup;
    await vi.waitFor(() => expect(windowFailed).toHaveBeenCalledOnce());
    expect(windowReady).not.toHaveBeenCalled();
    expect(document.querySelector(".ProseMirror")).toBeNull();
  });

});
