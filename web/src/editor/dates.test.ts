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
      "12月29日", "今天", "12月31日", "2027年1月2日", "2027年1月3日",
    ]);
    expect(dates()[3]!.title).toContain("3 天");
    vi.advanceTimersByTime(1100);
    expect(states()).toEqual(["overdue", "overdue", "today", "soon", "soon"]);
    vi.setSystemTime(new Date(2027, 0, 2, 7));
    window.dispatchEvent(new Event("focus"));
    expect(states()).toEqual(["overdue", "overdue", "overdue", "today", "soon"]);
    expect(dates()[2]!.textContent).toBe("2026年12月31日");
    expect(editor.getMarkdown()).toBe(source);
    expect(changed).not.toHaveBeenCalled();
    expect(editor.undo()).toBe(false);
  });

  it("mutes the checked row only, including after undo and language changes", () => {
    open("- [x] 外层 @2026-12-29\n    - [ ] 内层 @2026-12-30\n- [ ] @2027-01-01\n");
    expect(states()).toEqual(["done", "today", "soon"]);
    expect(dates()[0]!.title).toContain("已完成");
    host.querySelector<HTMLInputElement>("[data-task-checkbox]")!.click();
    expect(states()).toEqual(["overdue", "today", "soon"]);
    expect(editor.undo()).toBe(true);
    expect(states()).toEqual(["done", "today", "soon"]);
    setLanguage("en");
    editor.refreshDates!();
    expect(dates().map(date => date.textContent)).toEqual(["Dec 29", "Today", "Jan 1, 2027"]);
    expect(dates()[0]!.title).toContain("Completed");
    expect(dates()[1]!.title).toContain("Dec 30, 2026");
    expect(changed).toHaveBeenCalledTimes(2);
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
