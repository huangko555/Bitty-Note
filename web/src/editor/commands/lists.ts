import { Fragment, type Node as ProseMirrorNode, type ResolvedPos } from "prosemirror-model";
import { liftListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { EditorState, Selection, TextSelection, type Transaction } from "prosemirror-state";
import type { ListKind } from "../editor";
import { noteSchema } from "../schema";

export function listItemCheckedAt($from: ResolvedPos): boolean | null {
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type === noteSchema.nodes.list_item) return node.attrs.checked;
  }
  return null;
}

export function splitCurrentListItem(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const checked = listItemCheckedAt(state.selection.$from);
  return splitListItem(noteSchema.nodes.list_item, {
    checked: typeof checked === "boolean" ? false : null,
  })(state, dispatch);
}

export function exitEmptyListItem(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const { $from, empty } = state.selection;
  if (
    !empty
    || $from.parent.type !== noteSchema.nodes.paragraph
    || $from.parent.content.size !== 0
    || $from.parentOffset !== 0
  ) {
    return false;
  }
  for (let depth = $from.depth - 1; depth > 0; depth -= 1) {
    if ($from.node(depth).type === noteSchema.nodes.list_item) {
      return liftListItem(noteSchema.nodes.list_item)(state, dispatch);
    }
  }
  return false;
}

export function liftListItemAtStart(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const { $from, empty } = state.selection;
  if (
    !empty
    || $from.parent.type !== noteSchema.nodes.paragraph
    || $from.parentOffset !== 0
  ) {
    return false;
  }
  for (let depth = $from.depth - 1; depth > 0; depth -= 1) {
    if ($from.node(depth).type !== noteSchema.nodes.list_item) continue;
    if ($from.index(depth) !== 0) return false;
    return liftListItem(noteSchema.nodes.list_item)(state, dispatch);
  }
  return false;
}

export function joinEmptyParagraphAfterList(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const { $from, empty } = state.selection;
  if (
    !empty
    || $from.depth !== 1
    || $from.parent.type !== noteSchema.nodes.paragraph
    || $from.parent.content.size !== 0
    || $from.parentOffset !== 0
  ) {
    return false;
  }
  const paragraphStart = $from.before(1);
  const previous = state.doc.resolve(paragraphStart).nodeBefore;
  if (
    previous?.type !== noteSchema.nodes.bullet_list
    && previous?.type !== noteSchema.nodes.ordered_list
  ) {
    return false;
  }
  if (dispatch) {
    const transaction = state.tr.delete(paragraphStart, $from.after(1));
    transaction.setSelection(
      Selection.near(transaction.doc.resolve(paragraphStart), -1),
    );
    dispatch(transaction.scrollIntoView());
  }
  return true;
}

export function joinParagraphAfterList(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const { $from, empty } = state.selection;
  if (
    !empty
    || $from.depth !== 1
    || $from.parent.type !== noteSchema.nodes.paragraph
    || $from.parent.content.size === 0
    || $from.parentOffset !== 0
  ) {
    return false;
  }
  const paragraphStart = $from.before(1);
  const previous = state.doc.resolve(paragraphStart).nodeBefore;
  if (
    previous?.type !== noteSchema.nodes.bullet_list
    && previous?.type !== noteSchema.nodes.ordered_list
  ) {
    return false;
  }
  const lastItem = previous.lastChild;
  const lastParagraph = lastItem?.firstChild;
  if (!lastItem || lastParagraph?.type !== noteSchema.nodes.paragraph) return false;

  if (dispatch) {
    const listStart = paragraphStart - previous.nodeSize;
    const lastItemStart = listStart + 1 + previous.content.size - lastItem.nodeSize;
    const insertionPosition = lastItemStart + 2 + lastParagraph.content.size;
    const transaction = state.tr.delete(paragraphStart, $from.after(1));
    transaction.insert(insertionPosition, $from.parent.content);
    transaction.setSelection(TextSelection.create(transaction.doc, insertionPosition));
    dispatch(transaction.scrollIntoView());
  }
  return true;
}

export function nearestList(state: Pick<EditorState, "selection">) {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type === noteSchema.nodes.bullet_list || node.type === noteSchema.nodes.ordered_list) {
      return { node, position: $from.before(depth), depth };
    }
  }
  return null;
}

export function sinkListItemAcrossTypes(
  state: EditorState,
  dispatch?: (transaction: Transaction) => void,
): boolean {
  if (!state.selection.empty) return false;
  const current = nearestList(state);
  if (!current || state.selection.$from.index(current.depth) !== 0) {
    return false;
  }

  const previous = state.doc.resolve(current.position).nodeBefore;
  if (
    !previous
    || (previous.type !== noteSchema.nodes.bullet_list
      && previous.type !== noteSchema.nodes.ordered_list)
    || previous.type === current.node.type
  ) {
    return false;
  }
  if (!dispatch) return true;

  const item = current.node.firstChild!;
  const previousItem = previous.lastChild!;
  const nestedList = current.node.type.create(current.node.attrs, item);
  const extendedPreviousItem = previousItem.copy(
    previousItem.content.append(Fragment.from(nestedList)),
  );
  const extendedPrevious = previous.copy(
    previous.content.replaceChild(previous.childCount - 1, extendedPreviousItem),
  );
  const remainingContent = current.node.content.cut(item.nodeSize);
  const replacement = [extendedPrevious];
  if (remainingContent.size) {
    const remainingAttrs = current.node.type === noteSchema.nodes.ordered_list
      ? { ...current.node.attrs, order: Number(current.node.attrs.order) + 1 }
      : current.node.attrs;
    replacement.push(current.node.type.create(remainingAttrs, remainingContent));
  }

  const paragraph = state.selection.$from.parent;
  const paragraphOffset = state.selection.$from.parentOffset;
  const from = current.position - previous.nodeSize;
  const transaction = state.tr.replaceWith(
    from,
    current.position + current.node.nodeSize,
    replacement,
  );
  let paragraphPosition = -1;
  transaction.doc.descendants((node, position) => {
    if (node === paragraph) paragraphPosition = position;
  });
  if (paragraphPosition >= 0) {
    transaction.setSelection(TextSelection.create(
      transaction.doc,
      paragraphPosition + 1 + paragraphOffset,
    ));
  }
  dispatch(transaction.scrollIntoView());
  return true;
}

const COMPLETED_PREFIX = "[✓] ";
const COMPLETED_PREFIX_PATTERN = /^\s*(?:\[✓\]|✓)\s*/u;

function stripCompletedPrefix(content: Fragment): { content: Fragment; completed: boolean } {
  const paragraph = content.firstChild;
  if (!paragraph || paragraph.type !== noteSchema.nodes.paragraph) {
    return { content, completed: false };
  }
  const match = COMPLETED_PREFIX_PATTERN.exec(paragraph.textContent);
  if (!match) return { content, completed: false };

  const children: ProseMirrorNode[] = [paragraph.copy(paragraph.content.cut(match[0].length))];
  for (let index = 1; index < content.childCount; index += 1) {
    children.push(content.child(index));
  }
  return { content: Fragment.fromArray(children), completed: true };
}

function addCompletedPrefix(content: Fragment): Fragment {
  const stripped = stripCompletedPrefix(content).content;
  const paragraph = stripped.firstChild;
  if (!paragraph || paragraph.type !== noteSchema.nodes.paragraph) return stripped;

  const children: ProseMirrorNode[] = [paragraph.copy(
    Fragment.from(noteSchema.text(COMPLETED_PREFIX)).append(paragraph.content),
  )];
  for (let index = 1; index < stripped.childCount; index += 1) {
    children.push(stripped.child(index));
  }
  return Fragment.fromArray(children);
}

function convertedItemContent(
  content: Fragment,
  sourceChecked: boolean | null,
  kind: ListKind,
): { content: Fragment; checked: boolean | null } {
  if (kind !== "task") {
    return {
      content: sourceChecked === true ? addCompletedPrefix(content) : content,
      checked: null,
    };
  }
  if (typeof sourceChecked === "boolean") return { content, checked: sourceChecked };
  const stripped = stripCompletedPrefix(content);
  return { content: stripped.content, checked: stripped.completed };
}

function convertListNode(listNode: ProseMirrorNode, kind: ListKind): ProseMirrorNode {
  const items: ProseMirrorNode[] = [];
  listNode.forEach((item) => {
    items.push(convertListItemNode(item, kind));
  });
  return createListNode(kind, items);
}

function convertListItemNode(item: ProseMirrorNode, kind: ListKind): ProseMirrorNode {
  const converted = convertedItemContent(item.content, item.attrs.checked, kind);
  return noteSchema.nodes.list_item.create(
    { ...item.attrs, checked: converted.checked },
    converted.content,
  );
}

function createListNode(kind: ListKind, items: ProseMirrorNode[]): ProseMirrorNode {
  const listType = kind === "ordered"
    ? noteSchema.nodes.ordered_list
    : noteSchema.nodes.bullet_list;
  return listType.create(kind === "ordered" ? { order: 1 } : undefined, items);
}

function mapConvertedTextOffset(
  source: ProseMirrorNode,
  target: ProseMirrorNode,
  offset: number,
): number {
  const sourceText = source.textContent;
  const targetText = target.textContent;
  if (targetText.endsWith(sourceText)) {
    return Math.min(offset + targetText.length - sourceText.length, target.content.size);
  }
  if (sourceText.endsWith(targetText)) {
    return Math.max(0, Math.min(
      offset - (sourceText.length - targetText.length),
      target.content.size,
    ));
  }
  return Math.min(offset, target.content.size);
}

function restoreSelectionInReplacedList(
  state: EditorState,
  transaction: Transaction,
  list: { position: number; depth: number },
): void {
  const { $from } = state.selection;
  if (!state.selection.empty || !$from.parent.isTextblock || $from.depth <= list.depth) return;

  const path: number[] = [];
  for (let depth = list.depth + 1; depth <= $from.depth; depth += 1) {
    path.push($from.index(depth));
  }

  let target = transaction.doc.nodeAt(list.position);
  let relativePosition = 0;
  for (const index of path) {
    if (!target || index < 0 || index >= target.childCount) return;
    for (let sibling = 0; sibling < index; sibling += 1) {
      relativePosition += target.child(sibling).nodeSize;
    }
    relativePosition += 1;
    target = target.child(index);
  }
  if (!target?.isTextblock) return;

  transaction.setSelection(TextSelection.create(
    transaction.doc,
    list.position + relativePosition + 1
      + mapConvertedTextOffset($from.parent, target, $from.parentOffset),
  ));
}

interface NestedListItemUnit {
  source: ProseMirrorNode;
  item: ProseMirrorNode;
  sourceKind: ListKind;
  kind: ListKind;
  selected: boolean;
}

function convertNestedSelectedItems(
  state: EditorState,
  dispatch: ((transaction: Transaction) => void) | undefined,
  kind: ListKind,
): boolean {
  const existing = nearestList(state);
  if (
    !existing
    || existing.depth <= 1
    || state.selection.from <= existing.position
    || state.selection.to >= existing.position + existing.node.nodeSize
  ) {
    return false;
  }

  const units: NestedListItemUnit[] = [];
  let itemPosition = existing.position + 1;
  existing.node.forEach((item) => {
    const sourceKind: ListKind = existing.node.type === noteSchema.nodes.ordered_list
      ? "ordered"
      : typeof item.attrs.checked === "boolean" ? "task" : "bullet";
    const selected = selectionIntersects(
      state.selection,
      itemPosition,
      itemPosition + item.nodeSize,
    );
    units.push({
      source: item,
      item: selected ? convertListItemNode(item, kind) : item,
      sourceKind,
      kind: selected ? kind : sourceKind,
      selected,
    });
    itemPosition += item.nodeSize;
  });

  const selected = units.filter((unit) => unit.selected);
  if (selected.length === 0 || selected.every((unit) => unit.sourceKind === kind)) {
    return false;
  }
  if (!dispatch) return true;

  const groups: NestedListItemUnit[][] = [];
  for (const unit of units) {
    const previous = groups[groups.length - 1];
    if (previous?.[0]?.kind === unit.kind) previous.push(unit);
    else groups.push([unit]);
  }

  const replacement: ProseMirrorNode[] = [];
  let replacementPosition = existing.position;
  let anchor = -1;
  let head = -1;
  for (const group of groups) {
    const list = createListNode(group[0]!.kind, group.map((unit) => unit.item));
    let itemOffset = 0;
    for (const unit of group) {
      const paragraph = unit.item.firstChild;
      if (paragraph?.isTextblock) {
        const textPosition = replacementPosition + itemOffset + 3;
        if (unit.source.firstChild === state.selection.$from.parent) {
          anchor = textPosition + mapConvertedTextOffset(
            state.selection.$from.parent,
            paragraph,
            state.selection.$from.parentOffset,
          );
        }
        if (unit.source.firstChild === state.selection.$to.parent) {
          head = textPosition + mapConvertedTextOffset(
            state.selection.$to.parent,
            paragraph,
            state.selection.$to.parentOffset,
          );
        }
      }
      itemOffset += unit.item.nodeSize;
    }
    replacement.push(list);
    replacementPosition += list.nodeSize;
  }

  const transaction = state.tr.replaceWith(
    existing.position,
    existing.position + existing.node.nodeSize,
    replacement,
  );
  if (anchor >= 0) {
    transaction.setSelection(TextSelection.create(
      transaction.doc,
      anchor,
      state.selection.empty || head < 0 ? undefined : head,
    ));
  }
  dispatch(transaction.scrollIntoView());
  return true;
}

export function listKind(state: EditorState): ListKind | null {
  const list = nearestList(state);
  if (!list) return null;
  if (list.node.type === noteSchema.nodes.ordered_list) return "ordered";
  return typeof listItemCheckedAt(state.selection.$from) === "boolean" ? "task" : "bullet";
}

interface ListItemUnit {
  type: "list-item";
  item: ProseMirrorNode;
  kind: ListKind;
  order: number;
  selected: boolean;
}

interface BlockUnit {
  type: "block";
  node: ProseMirrorNode;
  selected: boolean;
}

type RebuildUnit = ListItemUnit | BlockUnit;

function selectionIntersects(
  selection: EditorState["selection"],
  from: number,
  to: number,
): boolean {
  return selection.empty
    ? selection.from >= from && selection.from <= to
    : selection.from < to && selection.to > from;
}

function selectedUnits(state: EditorState): RebuildUnit[] {
  const units: RebuildUnit[] = [];
  state.doc.forEach((node, position) => {
    if (node.type !== noteSchema.nodes.bullet_list && node.type !== noteSchema.nodes.ordered_list) {
      const convertible = (
        node.type === noteSchema.nodes.paragraph
        || node.type === noteSchema.nodes.heading
      ) && node.content.size > 0;
      units.push({
        type: "block",
        node,
        selected: convertible && selectionIntersects(
          state.selection,
          position,
          position + node.nodeSize,
        ),
      });
      return;
    }

    let offset = 0;
    node.forEach((item, _itemOffset, index) => {
      const itemPosition = position + 1 + offset;
      const kind: ListKind = node.type === noteSchema.nodes.ordered_list
        ? "ordered"
        : typeof item.attrs.checked === "boolean" ? "task" : "bullet";
      units.push({
        type: "list-item",
        item,
        kind,
        order: node.type === noteSchema.nodes.ordered_list
          ? Number(node.attrs.order) + index
          : 1,
        selected: selectionIntersects(
          state.selection,
          itemPosition,
          itemPosition + item.nodeSize,
        ),
      });
      offset += item.nodeSize;
    });
  });
  return units;
}

function convertSelectedUnits(
  state: EditorState,
  dispatch: ((tr: Transaction) => void) | undefined,
  kind: ListKind,
): boolean {
  const collapsedList = state.selection.empty ? nearestList(state) : null;
  if (state.selection.empty && (!collapsedList || collapsedList.depth !== 1)) return false;
  const units = selectedUnits(state);
  const selected = units.filter((unit) => unit.selected);
  if (!selected.some((unit) => unit.type === "list-item")) return false;

  const removeList = selected.every(
    (unit) => unit.type === "list-item" && unit.kind === kind,
  );
  if (!dispatch) return true;

  const rebuilt: RebuildUnit[] = [];
  for (const unit of units) {
    if (!unit.selected) {
      rebuilt.push(unit);
      continue;
    }
    if (removeList && unit.type === "list-item") {
      const content = unit.item.attrs.checked === true
        ? addCompletedPrefix(unit.item.content)
        : unit.item.content;
      content.forEach((node) => {
        rebuilt.push({ type: "block", node, selected: true });
      });
      continue;
    }

    const content = unit.type === "list-item"
      ? unit.item.content
      : Fragment.from(noteSchema.nodes.paragraph.create(null, unit.node.content));
    const converted = convertedItemContent(
      content,
      unit.type === "list-item" ? unit.item.attrs.checked : null,
      kind,
    );
    rebuilt.push({
      type: "list-item",
      item: noteSchema.nodes.list_item.create(
        { checked: converted.checked },
        converted.content,
      ),
      kind,
      order: 1,
      selected: true,
    });
  }

  const nodes: ProseMirrorNode[] = [];
  const selectedRanges: Array<{ from: number; to: number }> = [];
  let documentPosition = 0;
  for (let index = 0; index < rebuilt.length;) {
    const unit = rebuilt[index]!;
    if (unit.type === "block") {
      nodes.push(unit.node);
      if (unit.selected) {
        if (unit.node.isTextblock) {
          selectedRanges.push({
            from: documentPosition + 1,
            to: documentPosition + 1 + unit.node.content.size,
          });
        } else {
          unit.node.descendants((node, relativePosition) => {
            if (!node.isTextblock) return;
            selectedRanges.push({
              from: documentPosition + relativePosition + 2,
              to: documentPosition + relativePosition + 2 + node.content.size,
            });
          });
        }
      }
      documentPosition += unit.node.nodeSize;
      index += 1;
      continue;
    }

    const items: ListItemUnit[] = [unit];
    let nextIndex = index + 1;
    while (nextIndex < rebuilt.length) {
      const nextUnit = rebuilt[nextIndex];
      if (!nextUnit || nextUnit.type !== "list-item" || nextUnit.kind !== unit.kind) break;
      items.push(nextUnit);
      nextIndex += 1;
    }
    const list = (unit.kind === "ordered"
      ? noteSchema.nodes.ordered_list
      : noteSchema.nodes.bullet_list).create(
      unit.kind === "ordered" ? { order: unit.order } : undefined,
      items.map((item) => item.item),
    );
    let itemOffset = 0;
    for (const item of items) {
      if (item.selected) {
        const paragraph = item.item.firstChild;
        selectedRanges.push({
          from: documentPosition + itemOffset + 3,
          to: documentPosition + itemOffset + 3 + (paragraph?.content.size ?? 0),
        });
      }
      itemOffset += item.item.nodeSize;
    }
    nodes.push(list);
    documentPosition += list.nodeSize;
    index = nextIndex;
  }

  const nextDoc = noteSchema.nodes.doc.create(null, nodes);
  const transaction = state.tr.replaceWith(0, state.doc.content.size, nextDoc.content);
  if (selectedRanges.length > 0) {
    const first = selectedRanges[0]!;
    const last = selectedRanges[selectedRanges.length - 1]!;
    transaction.setSelection(TextSelection.create(
      transaction.doc,
      state.selection.empty
        ? first.from + Math.min(state.selection.$from.parentOffset, first.to - first.from)
        : first.from,
      state.selection.empty ? undefined : last.to,
    ));
  }
  dispatch(transaction.scrollIntoView());
  return true;
}

export function toggleList(
  state: EditorState,
  dispatch: ((tr: Transaction) => void) | undefined,
  kind: ListKind,
): boolean {
  if (convertNestedSelectedItems(state, dispatch, kind)) return true;
  if (convertSelectedUnits(state, dispatch, kind)) return true;

  const current = listKind(state);
  if (current === kind) {
    if (current === "task" && dispatch) {
      const existing = nearestList(state);
      if (!existing) return false;
      const itemIndex = state.selection.$from.index(existing.depth);
      const items: ProseMirrorNode[] = [];
      existing.node.forEach((item, _offset, index) => {
        items.push(index === itemIndex ? convertListItemNode(item, "bullet") : item);
      });
      const transaction = state.tr.replaceWith(
        existing.position,
        existing.position + existing.node.nodeSize,
        createListNode("bullet", items),
      );
      restoreSelectionInReplacedList(state, transaction, existing);
      const preparedState = state.apply(transaction);
      let liftTransaction: Transaction | null = null;
      if (!liftListItem(noteSchema.nodes.list_item)(preparedState, (next) => {
        liftTransaction = next;
      }) || !liftTransaction) return false;
      for (const step of (liftTransaction as Transaction).steps) transaction.step(step);
      transaction.setSelection(TextSelection.create(
        transaction.doc,
        (liftTransaction as Transaction).selection.from,
        (liftTransaction as Transaction).selection.to,
      ));
      dispatch(transaction.scrollIntoView());
      return true;
    }
    return liftListItem(noteSchema.nodes.list_item)(state, dispatch);
  }

  const existing = nearestList(state);
  const targetType = kind === "ordered"
    ? noteSchema.nodes.ordered_list
    : noteSchema.nodes.bullet_list;
  if (existing) {
    if (dispatch) {
      const transaction = state.tr.replaceWith(
        existing.position,
        existing.position + existing.node.nodeSize,
        convertListNode(existing.node, kind),
      );
      restoreSelectionInReplacedList(state, transaction, existing);
      dispatch(transaction.scrollIntoView());
    }
    return true;
  }

  return wrapInList(targetType)(state, dispatch && ((transaction) => {
    if (kind === "task") {
      const wrapped = nearestList(transaction);
      if (wrapped) {
        const selection = transaction.selection;
        transaction.replaceWith(
          wrapped.position,
          wrapped.position + wrapped.node.nodeSize,
          convertListNode(wrapped.node, kind),
        );
        transaction.setSelection(TextSelection.create(
          transaction.doc,
          selection.from,
          selection.to,
        ));
      }
    }
    dispatch(transaction.scrollIntoView());
  }));
}
