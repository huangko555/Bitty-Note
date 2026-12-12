import { closeHistory } from "prosemirror-history";
import { InputRule, inputRules, textblockTypeInputRule, wrappingInputRule } from "prosemirror-inputrules";
import type { Command } from "prosemirror-state";
import { findWrapping } from "prosemirror-transform";
import { inBackticks, isDate } from "../calendar";
import { DEFAULT_HIGHLIGHT_COLOR, isHighlightColor } from "../highlight";
import { noteSchema } from "../schema";

// Delete a date in its own undo step, even if it was just typed.
export function deleteDate(direction: -1 | 1): Command {
  return (state, dispatch) => {
    const { from, to } = state.selection;
    if (to - from > 1) return false;
    const start = from === to && direction === -1 ? from - 1 : from;
    if (start < 0 || state.doc.nodeAt(start)?.type !== noteSchema.nodes.date) return false;
    dispatch?.(closeHistory(state.tr.delete(start, start + 1)).scrollIntoView());
    return true;
  };
}

function dateInputRule(): InputRule {
  return new InputRule(/@(\d{4}-\d{2}-\d{2})$/, (state, match, start, end) => {
    const date = match[1];
    if (!isDate(date)) return null;
    const $start = state.doc.resolve(start);
    const before = $start.parent.textBetween(0, $start.parentOffset, "", "\ufffc");
    const after = state.doc.resolve(end).nodeAfter;
    if (before.endsWith("\\") || inBackticks(before, before.length, true) || /^\d/.test(after?.text ?? "")) return null;
    const marks = state.storedMarks ?? state.doc.resolve(end).marks();
    return state.tr.replaceWith(start, end, noteSchema.nodes.date.create({ date }, null, marks)).scrollIntoView();
  });
}

function markInputRule(
  pattern: RegExp,
  markName: "strong" | "em" | "strike" | "highlight",
): InputRule {
  return new InputRule(pattern, (state, match, matchStart, end) => {
    const marked = match[1];
    const text = match[match.length - 1];
    if (!marked || text === undefined) return null;
    const start = matchStart + match[0].length - marked.length;
    const closing = markName === "em" ? 1 : 2;
    const bodyEnd = start + marked.length - closing;
    const color = isHighlightColor(match[2]) ? match[2] : DEFAULT_HIGHLIGHT_COLOR;
    const mark = noteSchema.marks[markName].create(markName === "highlight" ? { color } : null);
    // The input-rule text contains U+FFFC for each inline atom. Remove only
    // the delimiters, preserving dates and any formatting inside the range.
    const tr = state.tr;
    if (bodyEnd <= end) tr.delete(bodyEnd, end).delete(start, bodyEnd - text.length);
    else if (!text.includes("\ufffc")) tr.insertText(text, start, end);
    else return null;
    return tr.addMark(start, start + text.length, mark);
  });
}

function taskInputRule(): InputRule {
  return new InputRule(/^- \[([ xX])\] $/, (state, match, start, end) => {
    const transaction = state.tr.delete(start, end);
    const $start = transaction.doc.resolve(start);
    const range = $start.blockRange();
    const wrapping = range && findWrapping(range, noteSchema.nodes.bullet_list);
    if (!range || !wrapping) return null;
    transaction.wrap(range, wrapping);
    const resolved = transaction.doc.resolve(start);
    for (let depth = resolved.depth; depth > 0; depth -= 1) {
      if (resolved.node(depth).type === noteSchema.nodes.list_item) {
        transaction.setNodeMarkup(resolved.before(depth), undefined, {
          checked: match[1]?.toLowerCase() === "x",
        });
        break;
      }
    }
    return transaction;
  });
}

export function inputRulePlugin() {
  return inputRules({
    rules: [
      dateInputRule(),
      textblockTypeInputRule(/^# $/, noteSchema.nodes.heading, { level: 1 }),
      taskInputRule(),
      wrappingInputRule(/^- $/, noteSchema.nodes.bullet_list),
      wrappingInputRule(/^(\d+)\. $/, noteSchema.nodes.ordered_list, (match) => ({
        order: Number(match[1] ?? 1),
      })),
      markInputRule(/(\*\*([^*]+)\*\*)$/, "strong"),
      markInputRule(/(~~([^~]+)~~)$/, "strike"),
      markInputRule(/(==(?:\{(red|yellow|blue|green)\})?([^=]+)==)$/, "highlight"),
      markInputRule(/(?:^|[^*])(\*([^*]+)\*)$/, "em"),
    ],
  });
}
