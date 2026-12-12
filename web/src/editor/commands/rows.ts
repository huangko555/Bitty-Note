import { Selection, TextSelection, type Command, type EditorState } from "prosemirror-state";
import { headingSectionEndIndex, moveRows, selectedDragRows } from "../drag/transforms";
import { foldable } from "../folding";
import { noteSchema } from "../schema";

function activeRow(state: EditorState): number | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type === noteSchema.nodes.list_item) return $from.before(depth);
  }
  return $from.depth && $from.node(1).isTextblock ? $from.before(1) : null;
}

export const toggleCurrentTask: Command = (state, dispatch) => {
  const pos = activeRow(state);
  if (pos === null) return false;
  const item = state.doc.nodeAt(pos);
  if (!item || typeof item.attrs.checked !== "boolean") return false;
  dispatch?.(state.tr.setNodeMarkup(pos, undefined, { ...item.attrs, checked: !item.attrs.checked }));
  return true;
};

export function foldCurrentRow(collapsed: boolean): Command {
  return (state, dispatch) => {
    const pos = activeRow(state);
    if (pos === null) return false;
    const item = state.doc.nodeAt(pos)!;
    if (!foldable(item, state.doc, state.doc.resolve(pos).index())) return false;
    if (Boolean(item.attrs.collapsed) !== collapsed) {
      const tr = state.tr.setNodeMarkup(pos, undefined, { ...item.attrs, collapsed });
      if (!state.selection.empty) tr.setSelection(Selection.near(tr.doc.resolve(state.selection.from)));
      dispatch?.(tr.scrollIntoView());
    }
    return true;
  };
}

export function moveCurrentRow(direction: -1 | 1): Command {
  return (state, dispatch) => {
    const pos = activeRow(state);
    if (pos === null) return false;
    const sources = selectedDragRows(state, pos);
    const edge = direction < 0 ? sources[0] : sources.at(-1);
    if (edge === undefined) return false;
    const $edge = state.doc.resolve(edge);
    const parent = $edge.parent;
    const index = $edge.index();
    const heading = parent.child(index).type === noteSchema.nodes.heading;
    let other = index + direction;
    if (heading) {
      if (direction > 0) other = headingSectionEndIndex(parent, index);
      else while (other >= 0 && parent.child(other).type !== noteSchema.nodes.heading) other--;
    }
    if (other < 0 || other >= parent.childCount) return true;
    const target = $edge.posAtIndex(other);
    const sibling = parent.child(other);
    if (sibling.type === noteSchema.nodes.bullet_list || sibling.type === noteSchema.nodes.ordered_list) {
      // Move the paragraph past the whole list, without turning it into a list item.
      const row = parent.child(index);
      if (sources.length !== 1 || !row.isTextblock) return false;
      const start = Math.min(edge, target);
      const replacement = direction > 0 ? [sibling, row] : [row, sibling];
      const tr = state.tr.replaceWith(start, start + row.nodeSize + sibling.nodeSize, replacement);
      const offset = edge + direction * sibling.nodeSize + 1 + state.selection.$from.parentOffset;
      dispatch?.(tr.setSelection(TextSelection.create(tr.doc, offset)).scrollIntoView());
      return true;
    }
    return moveRows(state, dispatch, sources, target, direction > 0 ? "after" : "before");
  };
}
