import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLanguage } from "../i18n";
import { createEditor, type EditorController } from "./editor";

describe("inline dates", () => {
  let host: HTMLElement;
  let editor: EditorController;
  const changed = vi.fn();
  const open = (markdown: string) => {
    editor = createEditor(host, markdown, {
      onChange: changed, onFocusChange: () => {}, onSelectionChange: () => {},
    }).controller;
  };
  const dates = () => Array.from(host.querySelectorAll<HTMLTimeElement>("time"));
  const states = () => dates().map(date => date.dataset.dateState);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 30, 23, 59, 59));
    setLanguage("zh-CN");
    changed.mockClear();
    host = document.createElement("div");
    document.body.append(host);
  });
  afterEach(() => {
    editor?.destroy();
    host.remove();
    setLanguage("en");
    vi.useRealTimers();
  });

  it("updates at local midnight and on wake without editing or adding undo history", () => {
    const source = "@2026-12-29 @2026-12-30 @2026-12-31 @2027-01-02 @2027-01-03\n";
    open(source);
    expect(states()).toEqual(["overdue", "today", "soon", "soon", "later"]);
    expect(dates().map(date => date.textContent)).toEqual([
      "过期1天", "今天", "明天", "3天后", "4天后",
    ]);
    expect(dates()[3]!.getAttribute("aria-label")).toContain("2027年1月2日 周六");
    vi.advanceTimersByTime(1100);
    expect(states()).toEqual(["overdue", "overdue", "today", "soon", "soon"]);
    expect(dates().map(date => date.textContent)).toEqual(["过期2天", "过期1天", "今天", "后天", "3天后"]);
    vi.setSystemTime(new Date(2027, 0, 2, 7));
    window.dispatchEvent(new Event("focus"));
    expect(states()).toEqual(["overdue", "overdue", "overdue", "today", "soon"]);
    expect(dates()[2]!.textContent).toBe("过期2天");
    expect(editor.getMarkdown()).toBe(source);
    expect(changed).not.toHaveBeenCalled();
    expect(editor.undo()).toBe(false);
  });

  it("mutes the checked row only, including after undo and language changes", () => {
    open("- [x] 外层 @2026-12-29\n    - [ ] 内层 @2026-12-30\n- [ ] @2027-01-01\n");
    expect(states()).toEqual(["done", "today", "soon"]);
    expect(dates()[0]!.getAttribute("aria-label")).toContain("已完成");
    expect(dates()[0]!.textContent).toBe("1天前");
    host.querySelector<HTMLInputElement>("[data-task-checkbox]")!.click();
    expect(states()).toEqual(["overdue", "today", "soon"]);
    expect(dates()[0]!.textContent).toBe("过期1天");
    expect(editor.undo()).toBe(true);
    expect(states()).toEqual(["done", "today", "soon"]);
    setLanguage("en");
    editor.refreshDates!();
    expect(dates().map(date => date.textContent)).toEqual(["1 day ago", "Today", "In 2 days"]);
    expect(dates()[0]!.getAttribute("aria-label")).toContain("Completed");
    expect(dates()[1]!.getAttribute("aria-label")).toContain("Dec 30, 2026");
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("uses relative English labels and keeps the exact day available without a native tooltip", () => {
    setLanguage("en");
    open("@2026-12-28 @2026-12-29 @2026-12-31 @2027-01-01 @2027-01-02 ~~@2026-12-28~~\n");
    expect(dates().map(date => date.textContent)).toEqual([
      "2 days overdue", "1 day overdue", "Tomorrow", "In 2 days", "In 3 days", "2 days ago",
    ]);
    const chip = dates()[2]!;
    expect(chip.title).toBe("");
    vi.spyOn(chip, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 60, 70, 18));
    chip.focus();
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Thu, Dec 31, 2026");
    chip.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(changed).not.toHaveBeenCalled();
  });

  it("keeps the hint visible on repeated hover and cancels it when the pointer leaves", () => {
    open("@2026-12-31\n");
    const chip = dates()[0]!;
    vi.spyOn(chip, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 60, 70, 18));
    const hover = () => chip.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    const leave = () => chip.dispatchEvent(new PointerEvent("pointerout", { bubbles: true }));
    const hint = () => document.querySelector('[role="tooltip"]');
    hover();
    leave();
    vi.advanceTimersByTime(350);
    expect(hint()).toBeNull();
    hover();
    vi.advanceTimersByTime(350);
    expect(hint()?.textContent).toBe("2026年12月31日 周四");
    hover();
    expect(hint()?.textContent).toBe("2026年12月31日 周四");
    leave();
    expect(hint()).toBeNull();
  });

  it("inserts at the caret, edits only the chosen date and undoes each date action separately", () => {
    open("开会 **@2026-12-29**\n");
    editor.setDate("2026-12-30");
    expect(editor.getMarkdown()).toBe("@2026-12-30开会 **@2026-12-29**\n");
    const original = dates()[1]!;
    editor.setDate("2026-12-31", original);
    expect(editor.getMarkdown()).toBe("@2026-12-30开会 **@2026-12-31**\n");
    editor.setDate(null, original);
    editor.setDate("2026-02-29", dates()[1]!);
    expect(changed).toHaveBeenCalledTimes(2);
    editor.setDate(null, dates()[1]!);
    expect(editor.getMarkdown()).toBe("@2026-12-30开会 \n");
    expect(editor.undo()).toBe(true);
    expect(states()).toEqual(["today", "soon"]);
    expect(editor.undo()).toBe(true);
    expect(states()).toEqual(["today", "overdue"]);
    expect(editor.undo()).toBe(true);
    expect(editor.getMarkdown()).toBe("开会 **@2026-12-29**\n");
    expect(editor.redo()).toBe(true);
    expect(states()).toEqual(["today", "overdue"]);
  });

  it("keeps a date distinct from an adjacent time or number after reopening", () => {
    open("13:00 开会\n");
    editor.setDate("2026-12-31");
    const saved = editor.getMarkdown();
    expect(saved).toBe("@2026-12-31 13:00 开会\n");
    editor.destroy();
    open(saved);
    expect(states()).toEqual(["soon"]);
    expect(host.querySelector("p")?.textContent).toContain("13:00 开会");
  });
});
