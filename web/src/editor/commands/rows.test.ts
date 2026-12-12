import { EditorState, TextSelection, type Command } from "prosemirror-state";
import { describe, expect, it } from "vitest";
import { parseMarkdown, serializeMarkdown } from "../markdown";
import { foldCurrentRow, moveCurrentRow, toggleCurrentTask } from "./rows";

function edit(markdown: string, target: string, ...commands: Command[]) {
  const parsed = parseMarkdown(markdown);
  if (parsed.mode === "raw") throw new Error(parsed.reason);
  let pos = -1;
  parsed.doc.descendants((node, at) => {
    if (node.isText && node.text === target) pos = at + 1;
  });
  expect(pos).toBeGreaterThan(0);
  let state = EditorState.create({ doc: parsed.doc, selection: TextSelection.create(parsed.doc, pos) });
  for (const command of commands) {
    expect(command(state, (transaction) => { state = state.apply(transaction); })).toBe(true);
    state.doc.check();
  }
  return { markdown: serializeMarkdown(state.doc), selected: state.selection.$from.parent.textContent };
}

describe("row shortcuts", () => {
  it("toggles an ordered task in place, then moves it with its children", () => {
    const result = edit("1. [ ] one\n    - nested\n2. [x] two\n", "one", toggleCurrentTask, moveCurrentRow(1));
    expect(result.markdown).toMatch(/1\. \[x\] two\n2\. \[x\] one\n +- nested/);
    expect(result.selected).toBe("one");
  });

  it("moves a heading with its section and leaves the caret on the heading", () => {
    const result = edit("# One\n\nfirst\n\n# Two\n\nsecond\n", "Two", moveCurrentRow(-1));
    expect(result.markdown).toBe("# Two\n\nsecond\n\n# One\n\nfirst\n");
    expect(result.selected).toBe("Two");
  });

  it("moves an ordinary paragraph across a list as a unit", () => {
    const result = edit("Intro\n\n- one\n- two\n", "Intro", moveCurrentRow(1));
    expect(result.markdown).toBe("- one\n- two\n\nIntro\n");
    expect(result.selected).toBe("Intro");
  });

  it("collapses and expands without discarding children", () => {
    const source = "# Plan\n\n- [ ] review\n";
    expect(edit(source, "Plan", foldCurrentRow(true)).markdown).toContain("bitty-folded");
    expect(edit(source, "Plan", foldCurrentRow(true), foldCurrentRow(false)).markdown).toBe(source);
  });
});
