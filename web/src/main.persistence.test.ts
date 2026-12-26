import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopApi } from "./api";
import type { BootstrapData, OpenedNote, SaveResult } from "./types";

const captured = vi.hoisted(() => ({ connectApi: vi.fn(), onChange: (_value: string) => {}, renders: 0 }));
vi.mock("./api", () => ({ connectApi: captured.connectApi }));
vi.mock("./editor/editor", () => ({
  handleWindowEditorHistoryShortcut: vi.fn(),
  createEditor: (host: HTMLElement, content: string, callbacks: { onChange(value: string): void }) => {
    captured.onChange = callbacks.onChange;
    captured.renders += 1;
    const element = document.createElement("div");
    element.className = "ProseMirror";
    element.textContent = content;
    host.append(element);
    return {
      snapshot: { mode: "wysiwyg", markdown: content },
      controller: {
        mode: "wysiwyg", destroy: () => element.remove(), focus: vi.fn(), clearSelection: vi.fn(),
        activeActions: () => new Set(), highlightState: () => null, ensureSelectionVisible: vi.fn(),
      },
    };
  },
}));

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

const saved = (revision: string): SaveResult => ({ status: "saved", revision, external_content: null, has_bom: false, newline: "\n" });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

class ResizeObserverStub { observe(): void {} disconnect(): void {} }
let api: DesktopApi;
let listeners: [string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined][];

describe("note persistence under asynchronous operations", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="app"></div>';
    captured.renders = 0;
    listeners = [];
    const add = window.addEventListener.bind(window);
    vi.spyOn(window, "addEventListener").mockImplementation((type, listener, options) => {
      listeners.push([type, listener, options]);
      add(type, listener, options);
    });
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.spyOn(window, "setInterval").mockReturnValue(0);
    api = {
      bootstrap: vi.fn().mockResolvedValue({ ...bootstrap, config: { ...bootstrap.config }, initial_note_data: { ...note } }),
      getAlwaysOnTop: vi.fn().mockResolvedValue(false),
      listQuickNotes: vi.fn().mockResolvedValue([]),
      setReadingPosition: vi.fn().mockResolvedValue(undefined),
      saveDraftCopy: vi.fn(),
      saveAsNote: vi.fn(),
      switchNote: vi.fn(),
      saveNote: vi.fn().mockResolvedValue(saved("revision-2")),
      openNote: vi.fn().mockResolvedValue({ ...note }),
      changedNote: vi.fn().mockResolvedValue(null),
      renameNote: vi.fn(),
      setUpdateReady: vi.fn().mockResolvedValue(undefined),
      windowReady: vi.fn().mockResolvedValue(undefined),
      showMainWindow: vi.fn().mockResolvedValue(undefined),
      closeWindow: vi.fn().mockResolvedValue(undefined),
      cancelClose: vi.fn().mockResolvedValue(undefined),
    } as unknown as DesktopApi;
    captured.connectApi.mockResolvedValue(api);
    const { startup } = await import("./main");
    await startup;
    await vi.waitFor(() => expect(api.windowReady).toHaveBeenCalled());
  });

  afterEach(() => {
    for (const [type, listener, options] of listeners) window.removeEventListener(type, listener, options);
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    document.documentElement.className = "";
  });

  function button(selector: string) {
    return document.querySelector<HTMLButtonElement>(selector)!;
  }

  function poll() {
    const timer = vi.mocked(window.setInterval).mock.calls.find(([, delay]) => delay === 1200)!;
    (timer[0] as () => void)();
  }

  it("refreshes idle windows silently and preserves the reading position", async () => {
    document.querySelector<HTMLElement>(".editor-host")!.scrollTop = 124;
    vi.mocked(api.changedNote).mockResolvedValueOnce({ ...note, content: "Updated", revision: "external" });
    poll();
    await vi.waitFor(() => expect(document.querySelector(".ProseMirror")!.textContent).toBe("Updated"));
    expect(document.querySelector(".editor-host")!.scrollTop).toBe(124);
    expect(document.querySelector(".toast")).toBeNull();
    poll();
    expect(api.changedNote).toHaveBeenLastCalledWith(note.name, "external");
    expect(api.saveNote).not.toHaveBeenCalled();
  });

  it("does not refresh during composition or replace edits begun during a background read", async () => {
    window.dispatchEvent(new CompositionEvent("compositionstart"));
    poll();
    expect(api.changedNote).not.toHaveBeenCalled();
    window.dispatchEvent(new CompositionEvent("compositionend"));
    const pending = deferred<OpenedNote>();
    vi.mocked(api.changedNote).mockReturnValueOnce(pending.promise);
    poll();
    expect(api.changedNote).toHaveBeenCalledOnce();
    captured.onChange("user draft");
    pending.resolve({ ...note, content: "Updated", revision: "external" });
    await vi.advanceTimersByTimeAsync(401);
    expect(captured.renders).toBe(1);
    expect(vi.mocked(api.saveNote).mock.calls[0]![1]).toBe("user draft");
  });

  it("copies the absolute path of the active note only", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    button("#note-menu-button").click();
    button('[data-action="copy-path"]').click();
    expect(writeText).toHaveBeenCalledWith("C:\\Notes\\Startup.md");
    expect(api.saveNote).not.toHaveBeenCalled();
  });

  it("switches only after saving the current edit and refuses stale commands", async () => {
    const pending = deferred<SaveResult>();
    vi.mocked(api.saveNote).mockReturnValueOnce(pending.promise);
    vi.mocked(api.switchNote).mockResolvedValue({ ...note, name: "新周.md", background: "mint" });
    captured.onChange("latest");
    const switchResult = window.desktopNotesCommand!(note.name, "新周.md");
    expect(api.switchNote).not.toHaveBeenCalled();
    expect(await window.desktopNotesCommand!(note.name, null)).toBe("WINDOW_BUSY");
    pending.resolve(saved("rev2"));
    expect(await switchResult).toBe("switched");
    expect(api.switchNote).toHaveBeenCalledWith(note.name, "新周.md");
    expect(document.querySelector(".app-shell")?.getAttribute("data-note-background")).toBe("mint");
    expect(await window.desktopNotesCommand!(note.name, null)).toBe("WINDOW_BUSY");
    expect(api.closeWindow).not.toHaveBeenCalled();
  });

  it("keeps drafts on conflict for both remote switch and close", async () => {
    captured.onChange("unsaved");
    vi.mocked(api.saveNote).mockResolvedValue({ ...saved("rev2"), status: "conflict", external_content: "external" });
    expect(await window.desktopNotesCommand!(note.name, null)).toBe("SAVE_CONFLICT");
    expect(await window.desktopNotesCommand!(note.name, "Next.md")).toBe("SAVE_CONFLICT");
    expect(api.switchNote).not.toHaveBeenCalled();
    expect(api.closeWindow).not.toHaveBeenCalled();
  });

  it("saves pending edits before a single title-bar close, even on a double click", async () => {
    captured.onChange("last edit");
    const close = button("#window-close-button");
    close.click();
    close.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.mocked(api.saveNote).mock.calls[0]![1]).toBe("last edit");
    expect(api.saveNote).toHaveBeenCalledBefore(vi.mocked(api.closeWindow));
    expect(api.closeWindow).toHaveBeenCalledOnce();
  });

  it("keeps the note open for retry when the title-bar close cannot save", async () => {
    vi.mocked(api.saveNote).mockRejectedValueOnce(new Error("read-only file"));
    captured.onChange("unsaved edit");
    button("#window-close-button").click();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.closeWindow).not.toHaveBeenCalled();
    expect(api.cancelClose).toHaveBeenCalled();
    expect(document.querySelector(".modal-actions .primary")).not.toBeNull();
  });

  it("leaves IME composition intact and saves before remote close", async () => {
    window.dispatchEvent(new Event("compositionstart"));
    expect(await window.desktopNotesCommand!(note.name, null)).toBe("WINDOW_BUSY");
    expect(api.closeWindow).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("compositionend"));
    captured.onChange("输入");
    expect(await window.desktopNotesCommand!(note.name, null)).toBe("closing");
    expect(api.saveNote).toHaveBeenCalledBefore(vi.mocked(api.closeWindow));
    expect(api.closeWindow).toHaveBeenCalledOnce();
  });

  it("coalesces scroll pauses and saves the latest reading position only once on blur or close", async () => {
    const scroller = document.querySelector<HTMLElement>(".editor-host")!;
    for (const offset of [32, 64, 96]) {
      scroller.scrollTop = offset;
      scroller.dispatchEvent(new Event("scroll"));
      await vi.advanceTimersByTimeAsync(750);
    }
    expect(api.setReadingPosition).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.setReadingPosition).toHaveBeenCalledWith(note.name, 96);
    window.dispatchEvent(new Event("blur"));
    await vi.advanceTimersByTimeAsync(0);
    expect(api.setReadingPosition).toHaveBeenCalledOnce();
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event("scroll"));
    window.desktopNotesRequestClose?.();
    await vi.advanceTimersByTimeAsync(3000);
    expect(api.setReadingPosition).toHaveBeenCalledTimes(2);
    expect(api.setReadingPosition).toHaveBeenLastCalledWith(note.name, 0);
    expect(api.closeWindow).toHaveBeenCalledOnce();
    expect(api.saveNote).not.toHaveBeenCalled();
  });

  it("flushes after 2.5 seconds of continuous input and immediately on blur", async () => {
    for (let i = 0; i < 9; i++) {
      captured.onChange(`edit ${i}`);
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(api.saveNote).toHaveBeenCalledOnce();
    expect(vi.mocked(api.saveNote).mock.calls[0]?.[1]).toBe("edit 8");
    captured.onChange("backgrounded");
    window.dispatchEvent(new Event("blur"));
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.mocked(api.saveNote).mock.calls[1]?.[1]).toBe("backgrounded");
    await vi.advanceTimersByTimeAsync(3000);
    expect(api.saveNote).toHaveBeenCalledTimes(2);
  });

  it("keeps retry reachable and traps focus after copying a failed save", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.mocked(api.saveNote).mockRejectedValueOnce(new Error("read-only file"));
    captured.onChange("precious draft");
    await vi.advanceTimersByTimeAsync(400);
    const retry = button(".modal-actions .primary");
    expect(document.activeElement).toBe(retry);
    retry.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    const copy = button(".modal-actions button");
    expect(document.activeElement).toBe(copy);
    copy.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(writeText).toHaveBeenCalledWith("precious draft");
    expect(retry.isConnected).toBe(true);
    expect(document.querySelector<HTMLElement>("#app")!.inert).toBe(true);
    retry.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.saveNote).toHaveBeenCalledTimes(2);
    expect(document.querySelector(".modal-panel")).toBeNull();
    expect(document.querySelector<HTMLElement>("#app")!.inert).toBe(false);
    window.desktopNotesRequestClose?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.closeWindow).toHaveBeenCalledOnce();
  });

  it("saves a conflicted draft to another file without writing the external version", async () => {
    vi.mocked(api.saveNote).mockResolvedValueOnce({ ...saved("other"), status: "conflict", external_content: "agent" });
    vi.mocked(api.saveDraftCopy).mockResolvedValue({ ...note, name: "other.md", content: "local" });
    captured.onChange("local");
    await vi.advanceTimersByTimeAsync(400);
    button(".modal-actions .primary").click();
    button('.create-panel [data-action="cancel"]').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector(".modal-panel .danger")).toBeTruthy();
    button(".modal-actions .primary").click();
    document.querySelector<HTMLInputElement>(".create-panel input")!.value = "other";
    button('.create-panel [data-action="confirm"]').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.saveDraftCopy).toHaveBeenCalledWith(expect.objectContaining({ name: note.name }), "other", "local");
    expect(api.saveNote).toHaveBeenCalledOnce();
    expect(document.querySelector(".window-title-text")?.textContent).toContain("other.md");
    expect(api.showMainWindow).not.toHaveBeenCalled();
    expect(api.closeWindow).not.toHaveBeenCalled();
  });

  it("requires a second explicit decision to discard a draft whose file is missing", async () => {
    vi.mocked(api.saveNote).mockResolvedValueOnce({ ...saved("gone"), status: "missing" });
    captured.onChange("do not lose me");
    await vi.advanceTimersByTimeAsync(400);
    button(".modal-actions button:last-child").click();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.closeWindow).not.toHaveBeenCalled();
    button('.modal-actions [data-action="cancel"]').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelectorAll(".modal-actions button")).toHaveLength(4);
    button(".modal-actions button:last-child").click();
    button(".modal-actions .danger").click();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.showMainWindow).toHaveBeenCalledOnce();
    expect(api.closeWindow).toHaveBeenCalledOnce();
  });

  it("saves before switching, ignores composing Enter and submits only once", async () => {
    const pending = deferred<OpenedNote>();
    vi.mocked(api.saveAsNote).mockReturnValue(pending.promise);
    captured.onChange("newest");
    button('[data-action="note-menu"]').click();
    button('[data-action="save-as"]').click();
    const field = document.querySelector<HTMLInputElement>(".create-panel input")!;
    expect(field.value).toBe(note.name.replace(/\.md$/i, ""));
    field.value = "Next";
    const enter = (isComposing = false) =>
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing, bubbles: true }));
    enter(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(api.saveNote).not.toHaveBeenCalled();
    enter();
    enter();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.saveAsNote).toHaveBeenCalledExactlyOnceWith(note.name, "Next", "revision-2");
    expect(vi.mocked(api.saveNote).mock.calls[0]?.[1]).toBe("newest");
    pending.resolve({ ...note, content: "newest", name: "Next.md" });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector(".window-title-text")?.textContent).toContain("Next.md");
    expect(api.closeWindow).not.toHaveBeenCalled();
    expect(api.showMainWindow).not.toHaveBeenCalled();
  });

  it("applies preferences without replacing the editor or losing a pending draft", async () => {
    captured.onChange("pending");
    const host = document.querySelector<HTMLElement>(".editor-host")!;
    host.scrollTop = 42;
    window.desktopNotesPreferences?.({ theme: "dark", editor_font_size: 18, language: "en" });
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.style.getPropertyValue("--editor-font-size")).toBe("18px");
    expect(host.scrollTop).toBe(42);
    expect(captured.renders).toBe(1);
    await vi.advanceTimersByTimeAsync(400);
    expect(vi.mocked(api.saveNote).mock.calls[0]?.[1]).toBe("pending");
  });

  it("waits for edits made during a save before closing", async () => {
    const first = deferred<SaveResult>();
    vi.mocked(api.saveNote).mockReturnValueOnce(first.promise);
    captured.onChange("first edit");
    window.desktopNotesRequestClose?.();
    await vi.waitFor(() => expect(api.saveNote).toHaveBeenCalledTimes(1));
    captured.onChange("last edit");
    first.resolve(saved("revision-2"));
    await vi.waitFor(() => expect(api.closeWindow).toHaveBeenCalledOnce());
    expect(api.saveNote).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.saveNote).mock.calls[1]?.[1]).toBe("last edit");
  });

  it("saves a background change made while the content save is pending", async () => {
    const first = deferred<SaveResult>();
    const writes: { background: unknown; content: string }[] = [];
    vi.mocked(api.saveNote).mockImplementation((value, content) => {
      writes.push({ background: value.background, content });
      return writes.length === 1 ? first.promise : Promise.resolve(saved("revision-3"));
    });
    captured.onChange("edited content");
    await vi.advanceTimersByTimeAsync(400);
    document.querySelector<HTMLButtonElement>('[data-action="note-menu"]')!.click();
    document.querySelector<HTMLButtonElement>('[data-background="mint"]')!.click();
    first.resolve(saved("revision-2"));
    await vi.advanceTimersByTimeAsync(500);
    expect(writes).toEqual([
      { background: "sky", content: "edited content" },
      { background: "mint", content: "edited content" },
    ]);
  });

  it("preserves typing while a rename request is in flight", async () => {
    const renamed = deferred<OpenedNote>();
    vi.mocked(api.renameNote).mockReturnValue(renamed.promise);
    const title = document.querySelector<HTMLElement>(".window-title")!;
    title.click(); title.click();
    const input = document.querySelector<HTMLInputElement>(".title-rename-input")!;
    input.value = "Renamed";
    expect(await window.desktopNotesCommand!(note.name, "Other.md")).toBe("WINDOW_BUSY");
    expect(await window.desktopNotesCommand!(note.name, null)).toBe("WINDOW_BUSY");
    expect(input.isConnected).toBe(true);
    expect(input.value).toBe("Renamed");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect(api.renameNote).toHaveBeenCalledOnce());
    expect(await window.desktopNotesCommand!(note.name, null)).toBe("WINDOW_BUSY");
    expect(api.closeWindow).not.toHaveBeenCalled();
    expect(api.switchNote).not.toHaveBeenCalled();
    captured.onChange("typed during rename");
    renamed.resolve({ ...note, name: "Renamed.md" });
    await vi.advanceTimersByTimeAsync(500);
    expect(api.saveNote).toHaveBeenCalled();
    expect(vi.mocked(api.saveNote).mock.calls.at(-1)?.[0].name).toBe("Renamed.md");
    expect(vi.mocked(api.saveNote).mock.calls.at(-1)?.[1]).toBe("typed during rename");
  });

  it("ignores an external-read response captured before a newer save", async () => {
    const disk = deferred<OpenedNote>();
    vi.mocked(api.openNote).mockReturnValue(disk.promise);
    window.dispatchEvent(new Event("focus"));
    captured.onChange("newest local edit");
    await vi.advanceTimersByTimeAsync(400);
    disk.resolve({ ...note, revision: "older-disk-revision", content: "stale disk snapshot" });
    await vi.advanceTimersByTimeAsync(0);
    expect(captured.renders).toBe(1);
  });

  it("does not close a note on a temporary read error", async () => {
    vi.mocked(api.openNote).mockRejectedValue(new Error("temporary file lock"));
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(api.closeWindow).not.toHaveBeenCalled();
    expect(api.showMainWindow).not.toHaveBeenCalled();
  });
});
