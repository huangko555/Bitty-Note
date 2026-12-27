import { closeHistory } from "prosemirror-history";
import { Fragment, type Node as ProseMirrorNode } from "prosemirror-model";
import { TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import { normalizeListDocument } from "../list-normalization";
import { preserveViewportInHistory } from "../history-viewport";
import { noteSchema } from "../schema";

export type RowDropSide = "before" | "after" | "inside";

type ListKind = "bullet" | "ordered" | "task";
export interface DraggedSourceRange {
  from: number;
  to: number;
}

export function nodeAtPath(node: ProseMirrorNode, path: readonly number[]): ProseMirrorNode {
  let current = node;
  for (const index of path) current = current.child(index);
  return current;
}

export function findNodePath(
  root: ProseMirrorNode,
  wanted: ProseMirrorNode,
  path: number[] = [],
): number[] | null {
  if (root === wanted) return path;
  for (let index = 0; index < root.childCount; index += 1) {
    const found = findNodePath(root.child(index), wanted, [...path, index]);
    if (found) return found;
  }
  return null;
}

export function pathStartsWith(path: readonly number[], prefix: readonly number[]): boolean {
  return prefix.length <= path.length
    && prefix.every((index, depth) => path[depth] === index);
}

function copyWithChildren(
  node: ProseMirrorNode,
  children: readonly ProseMirrorNode[],
): ProseMirrorNode {
  return node.copy(Fragment.fromArray([...children]));
}

function replaceNodeAtPath(
  root: ProseMirrorNode,
  path: readonly number[],
  replacement: ProseMirrorNode | null,
): ProseMirrorNode {
  if (path.length === 0) {
    if (!replacement) throw new Error("The document root cannot be removed.");
    return replacement;
  }
  const [index, ...rest] = path;
  const children: ProseMirrorNode[] = [];
  root.forEach((child) => children.push(child));
  if (rest.length === 0) {
    if (replacement) children[index!] = replacement;
    else children.splice(index!, 1);
  } else {
    children[index!] = replaceNodeAtPath(children[index!]!, rest, replacement);
  }
  return copyWithChildren(root, children);
}

function replaceNodeAtPathWithNodes(
  root: ProseMirrorNode,
  path: readonly number[],
  replacements: readonly ProseMirrorNode[],
): ProseMirrorNode {
  if (path.length === 0) throw new Error("The document root cannot be replaced with siblings.");
  const [index, ...rest] = path;
  const children: ProseMirrorNode[] = [];
  root.forEach((child) => children.push(child));
  if (rest.length === 0) {
    children.splice(index!, 1, ...replacements);
  } else {
    children[index!] = replaceNodeAtPathWithNodes(children[index!]!, rest, replacements);
  }
  return copyWithChildren(root, children);
}

function insertNodeAtPath(
  root: ProseMirrorNode,
  parentPath: readonly number[],
  index: number,
  inserted: ProseMirrorNode,
): ProseMirrorNode {
  const parent = nodeAtPath(root, parentPath);
  const children: ProseMirrorNode[] = [];
  parent.forEach((child) => children.push(child));
  children.splice(index, 0, inserted);
  return replaceNodeAtPath(root, parentPath, copyWithChildren(parent, children));
}

function insertNodesAtPath(
  root: ProseMirrorNode,
  parentPath: readonly number[],
  index: number,
  inserted: readonly ProseMirrorNode[],
): ProseMirrorNode {
  const parent = nodeAtPath(root, parentPath);
  const children: ProseMirrorNode[] = [];
  parent.forEach((child) => children.push(child));
  children.splice(index, 0, ...inserted);
  return replaceNodeAtPath(root, parentPath, copyWithChildren(parent, children));
}

export function headingSectionEndIndex(root: ProseMirrorNode, headingIndex: number): number {
  let index = headingIndex + 1;
  while (index < root.childCount && root.child(index).type !== noteSchema.nodes.heading) {
    index += 1;
  }
  return index;
}

export function pathIsWithinDraggedBlock(
  root: ProseMirrorNode,
  sourcePath: readonly number[],
  targetPath: readonly number[],
): boolean {
  const source = nodeAtPath(root, sourcePath);
  if (source.type !== noteSchema.nodes.heading) return pathStartsWith(targetPath, sourcePath);
  const start = sourcePath[0]!;
  return targetPath[0]! >= start && targetPath[0]! < headingSectionEndIndex(root, start);
}

export function headingOwnerIndex(
  root: ProseMirrorNode,
  targetPath: readonly number[],
): number | null {
  for (let index = targetPath[0]!; index >= 0; index -= 1) {
    if (root.child(index).type === noteSchema.nodes.heading) return index;
  }
  return null;
}

export function nodePositionAtPath(root: ProseMirrorNode, path: readonly number[]): number {
  let node = root;
  let position = 0;
  path.forEach((index, depth) => {
    for (let siblingIndex = 0; siblingIndex < index; siblingIndex += 1) {
      position += node.child(siblingIndex).nodeSize;
    }
    node = node.child(index);
    if (depth < path.length - 1) position += 1;
  });
  return position;
}

export function listItemAncestorPaths(
  root: ProseMirrorNode,
  path: readonly number[],
): number[][] {
  const ancestors: number[][] = [];
  for (let length = 1; length <= path.length; length += 1) {
    const candidate = path.slice(0, length);
    if (nodeAtPath(root, candidate).type === noteSchema.nodes.list_item) {
      ancestors.push(candidate);
    }
  }
  return ancestors;
}

function visibleRowCount(node: ProseMirrorNode): number {
  if (node.type === noteSchema.nodes.list_item) {
    let count = 1;
    node.descendants((descendant) => {
      if (descendant.type === noteSchema.nodes.list_item) count += 1;
    });
    return count;
  }
  if (
    node.type === noteSchema.nodes.bullet_list
    || node.type === noteSchema.nodes.ordered_list
  ) {
    let count = 0;
    node.descendants((descendant) => {
      if (descendant.type === noteSchema.nodes.list_item) count += 1;
    });
    return count;
  }
  return 1;
}

export function draggedRowCount(root: ProseMirrorNode, path: readonly number[]): number {
  const source = nodeAtPath(root, path);
  if (source.type !== noteSchema.nodes.heading) return visibleRowCount(source);
  const start = path[0]!;
  const end = headingSectionEndIndex(root, start);
  let count = 0;
  for (let index = start; index < end; index += 1) {
    count += visibleRowCount(root.child(index));
  }
  return count;
}

function listItemKind(list: ProseMirrorNode, item: ProseMirrorNode): ListKind {
  if (list.type === noteSchema.nodes.ordered_list) return "ordered";
  return typeof item.attrs.checked === "boolean" ? "task" : "bullet";
}

function listItemForKind(
  source: ProseMirrorNode,
  kind: ListKind,
  sourceKind: ListKind | null,
): ProseMirrorNode {
  if (source.type === noteSchema.nodes.list_item && sourceKind === kind) return source;
  const content = source.type === noteSchema.nodes.list_item
    ? source.content
    : source;
  const checked = kind === "task"
    ? sourceKind === "task" ? Boolean(source.attrs.checked) : false
    : null;
  return noteSchema.nodes.list_item.create(
    {
      ...(source.type === noteSchema.nodes.list_item ? source.attrs : {}),
      checked,
    },
    content,
  );
}

function rootNodeForSource(
  source: ProseMirrorNode,
  sourceKind: ListKind | null,
): { node: ProseMirrorNode; selected: ProseMirrorNode } {
  if (source.type !== noteSchema.nodes.list_item) return { node: source, selected: source };
  const list = (sourceKind === "ordered"
    ? noteSchema.nodes.ordered_list
    : noteSchema.nodes.bullet_list).create(
    sourceKind === "ordered" ? { order: 1 } : undefined,
    source,
  );
  return { node: list, selected: source };
}

function removeRowAtPath(
  root: ProseMirrorNode,
  path: readonly number[],
): ProseMirrorNode {
  const source = nodeAtPath(root, path);
  if (source.type !== noteSchema.nodes.list_item) {
    return replaceNodeAtPath(root, path, null);
  }
  const listPath = path.slice(0, -1);
  const list = nodeAtPath(root, listPath);
  if (list.childCount === 1) return replaceNodeAtPath(root, listPath, null);
  return replaceNodeAtPath(
    root,
    listPath,
    replaceNodeAtPath(list, [path[path.length - 1]!], null),
  );
}

function expandHeadingInDocument(
  root: ProseMirrorNode,
  heading: ProseMirrorNode | null,
): ProseMirrorNode {
  if (!heading?.attrs.collapsed) return root;
  const path = findNodePath(root, heading);
  if (!path || path.length !== 1) return root;
  return replaceNodeAtPath(
    root,
    path,
    heading.type.create(
      { ...heading.attrs, collapsed: false },
      heading.content,
      heading.marks,
    ),
  );
}

function isDraggableRowAtPath(root: ProseMirrorNode, path: readonly number[]): boolean {
  const node = nodeAtPath(root, path);
  if (node.type === noteSchema.nodes.list_item) {
    const parent = nodeAtPath(root, path.slice(0, -1));
    return parent.type === noteSchema.nodes.bullet_list
      || parent.type === noteSchema.nodes.ordered_list;
  }
  return path.length === 1
    && (node.type === noteSchema.nodes.paragraph || node.type === noteSchema.nodes.heading);
}

function textPositionFor(
  doc: ProseMirrorNode,
  parent: ProseMirrorNode,
  parentOffset: number,
): number | null {
  let result: number | null = null;
  doc.descendants((node, position) => {
    if (node === parent) {
      result = position + 1 + Math.min(parentOffset, node.content.size);
      return false;
    }
    return result === null;
  });
  return result;
}

function changedDocumentRange(
  previous: ProseMirrorNode,
  next: ProseMirrorNode,
): { from: number; previousTo: number; nextTo: number } {
  let prefixCount = 0;
  while (
    prefixCount < previous.childCount
    && prefixCount < next.childCount
    && previous.child(prefixCount).eq(next.child(prefixCount))
  ) {
    prefixCount += 1;
  }

  let suffixCount = 0;
  while (
    suffixCount < previous.childCount - prefixCount
    && suffixCount < next.childCount - prefixCount
    && previous.child(previous.childCount - suffixCount - 1)
      .eq(next.child(next.childCount - suffixCount - 1))
  ) {
    suffixCount += 1;
  }

  let from = 0;
  for (let index = 0; index < prefixCount; index += 1) {
    from += previous.child(index).nodeSize;
  }
  let previousTo = previous.content.size;
  let nextTo = next.content.size;
  for (let index = 0; index < suffixCount; index += 1) {
    previousTo -= previous.child(previous.childCount - index - 1).nodeSize;
    nextTo -= next.child(next.childCount - index - 1).nodeSize;
  }
  return { from, previousTo, nextTo };
}

export function lastNestedListIndex(item: ProseMirrorNode): number | null {
  for (let index = item.childCount - 1; index >= 0; index -= 1) {
    const child = item.child(index);
    if (
      child.type === noteSchema.nodes.bullet_list
      || child.type === noteSchema.nodes.ordered_list
    ) {
      return index;
    }
  }
  return null;
}

function listForKind(kind: ListKind, item: ProseMirrorNode): ProseMirrorNode {
  return (kind === "ordered"
    ? noteSchema.nodes.ordered_list
    : noteSchema.nodes.bullet_list).create(
    kind === "ordered" ? { order: 1 } : undefined,
    item,
  );
}

function dispatchMovedDocument(
  state: EditorState,
  dispatch: ((transaction: Transaction) => void) | undefined,
  nextDoc: ProseMirrorNode,
  selectionAnchor: { parent: ProseMirrorNode; offset: number },
  selectionHead: { parent: ProseMirrorNode; offset: number },
): boolean {
  nextDoc = normalizeListDocument(nextDoc);
  if (nextDoc.eq(state.doc)) return false;
  if (!dispatch) return true;

  const changed = changedDocumentRange(state.doc, nextDoc);
  const transaction = state.tr.replace(
    changed.from,
    changed.previousTo,
    nextDoc.slice(changed.from, changed.nextTo),
  );
  const nextAnchor = textPositionFor(
    transaction.doc,
    selectionAnchor.parent,
    selectionAnchor.offset,
  );
  const nextHead = textPositionFor(
    transaction.doc,
    selectionHead.parent,
    selectionHead.offset,
  );
  if (nextAnchor !== null && nextHead !== null) {
    transaction.setSelection(TextSelection.create(transaction.doc, nextAnchor, nextHead));
  }
  dispatch(preserveViewportInHistory(closeHistory(transaction).setMeta("rowDrag", true)));
  return true;
}

export function deleteRow(
  state: EditorState,
  dispatch: ((transaction: Transaction) => void) | undefined,
  sourcePosition: number,
): boolean {
  const source = state.doc.nodeAt(sourcePosition);
  if (!source) return false;
  const sourcePath = findNodePath(state.doc, source);
  if (!sourcePath || !isDraggableRowAtPath(state.doc, sourcePath)) return false;

  let nextDoc: ProseMirrorNode;
  if (source.type === noteSchema.nodes.heading) {
    const start = sourcePath[0]!;
    const children: ProseMirrorNode[] = [];
    state.doc.forEach((child) => children.push(child));
    children.splice(start, headingSectionEndIndex(state.doc, start) - start);
    nextDoc = copyWithChildren(state.doc, children);
  } else {
    nextDoc = removeRowAtPath(state.doc, sourcePath);
  }
  if (nextDoc.childCount === 0) {
    nextDoc = noteSchema.nodes.doc.create(null, noteSchema.nodes.paragraph.create());
  }
  nextDoc = normalizeListDocument(nextDoc);
  if (nextDoc.eq(state.doc)) return false;
  if (!dispatch) return true;

  const changed = changedDocumentRange(state.doc, nextDoc);
  dispatch(preserveViewportInHistory(
    state.tr.replace(
      changed.from,
      changed.previousTo,
      nextDoc.slice(changed.from, changed.nextTo),
    ).setMeta("rowDrag", true),
  ));
  return true;
}

export function moveRow(
  state: EditorState,
  dispatch: ((transaction: Transaction) => void) | undefined,
  sourcePosition: number,
  targetPosition: number,
  side: RowDropSide,
  expandHeading: ProseMirrorNode | null = null,
): boolean {
  const selectionAnchor = {
    parent: state.selection.$anchor.parent,
    offset: state.selection.$anchor.parentOffset,
  };
  const selectionHead = {
    parent: state.selection.$head.parent,
    offset: state.selection.$head.parentOffset,
  };
  const source = state.doc.nodeAt(sourcePosition);
  let target = state.doc.nodeAt(targetPosition);
  if (!source || !target || source === target) return false;

  const sourcePath = findNodePath(state.doc, source);
  let targetPath = findNodePath(state.doc, target);
  if (
    !sourcePath
    || !targetPath
    || !isDraggableRowAtPath(state.doc, sourcePath)
    || !isDraggableRowAtPath(state.doc, targetPath)
    || pathIsWithinDraggedBlock(state.doc, sourcePath, targetPath)
  ) {
    return false;
  }

  if (source.type === noteSchema.nodes.heading && target.type !== noteSchema.nodes.heading) {
    const ownerIndex = headingOwnerIndex(state.doc, targetPath);
    if (ownerIndex !== null) {
      target = state.doc.child(ownerIndex);
      targetPath = [ownerIndex];
      side = "after";
    }
  }
  if (
    side === "inside"
    && target.type !== noteSchema.nodes.list_item
    && target.type !== noteSchema.nodes.heading
  ) return false;


  if (source.type === noteSchema.nodes.heading) {
    const sectionStart = sourcePath[0]!;
    const sectionEnd = headingSectionEndIndex(state.doc, sectionStart);
    const section: ProseMirrorNode[] = [];
    for (let index = sectionStart; index < sectionEnd; index += 1) {
      section.push(state.doc.child(index));
    }

    const children: ProseMirrorNode[] = [];
    state.doc.forEach((child) => children.push(child));
    children.splice(sectionStart, sectionEnd - sectionStart);
    let nextDoc = copyWithChildren(state.doc, children);
    const nextTargetPath = findNodePath(nextDoc, target);
    if (!nextTargetPath) return false;

    if (target.type === noteSchema.nodes.list_item) {
      const listPath = nextTargetPath.slice(0, -1);
      const list = nodeAtPath(nextDoc, listPath);
      const targetIndex = nextTargetPath[nextTargetPath.length - 1]!;
      const insertionIndex = targetIndex + (side === "after" ? 1 : 0);
      if (listPath.length === 1) {
        const listChildren: ProseMirrorNode[] = [];
        list.forEach((child) => listChildren.push(child));
        const replacements: ProseMirrorNode[] = [];
        if (insertionIndex > 0) {
          replacements.push(copyWithChildren(list, listChildren.slice(0, insertionIndex)));
        }
        replacements.push(...section);
        if (insertionIndex < list.childCount) {
          replacements.push(copyWithChildren(list, listChildren.slice(insertionIndex)));
        }
        nextDoc = replaceNodeAtPathWithNodes(nextDoc, listPath, replacements);
      } else {
        const topLevelIndex = nextTargetPath[0]!;
        nextDoc = insertNodesAtPath(
          nextDoc,
          [],
          topLevelIndex + (side === "after" ? 1 : 0),
          section,
        );
      }
    } else {
      const targetIndex = nextTargetPath[0]!;
      const insertionIndex = target.type === noteSchema.nodes.heading && side === "after"
        ? headingSectionEndIndex(nextDoc, targetIndex)
        : targetIndex + (side === "after" ? 1 : 0);
      nextDoc = insertNodesAtPath(nextDoc, [], insertionIndex, section);
    }

    return dispatchMovedDocument(
      state,
      dispatch,
      nextDoc,
      selectionAnchor,
      selectionHead,
    );
  }

  let sourceKind: ListKind | null = null;
  if (source.type === noteSchema.nodes.list_item) {
    sourceKind = listItemKind(nodeAtPath(state.doc, sourcePath.slice(0, -1)), source);
  }

  let nextDoc = removeRowAtPath(state.doc, sourcePath);
  const nextTargetPath = pathStartsWith(sourcePath, targetPath)
    ? targetPath
    : findNodePath(nextDoc, target);
  if (!nextTargetPath) return false;

  if (side === "inside" && target.attrs.collapsed) {
    const nextTarget = nodeAtPath(nextDoc, nextTargetPath);
    nextDoc = replaceNodeAtPath(
      nextDoc,
      nextTargetPath,
      nextTarget.type.create(
        { ...nextTarget.attrs, collapsed: false },
        nextTarget.content,
        nextTarget.marks,
      ),
    );
  }

  let selectedNode: ProseMirrorNode;
  if (target.type === noteSchema.nodes.list_item) {
    const nextTarget = nodeAtPath(nextDoc, nextTargetPath);
    if (side === "inside") {
      const childListIndex = lastNestedListIndex(nextTarget);
      if (childListIndex !== null) {
        const childListPath = [...nextTargetPath, childListIndex];
        const childList = nodeAtPath(nextDoc, childListPath);
        selectedNode = listItemForKind(
          source,
          listItemKind(childList, childList.lastChild!),
          sourceKind,
        );
        nextDoc = insertNodeAtPath(
          nextDoc,
          childListPath,
          childList.childCount,
          selectedNode,
        );
      } else {
        const parentList = nodeAtPath(nextDoc, nextTargetPath.slice(0, -1));
        const targetKind = listItemKind(parentList, nextTarget);
        const childKind = sourceKind ?? targetKind;
        selectedNode = listItemForKind(source, childKind, sourceKind);
        nextDoc = insertNodeAtPath(
          nextDoc,
          nextTargetPath,
          nextTarget.childCount,
          listForKind(childKind, selectedNode),
        );
      }
    } else {
      const listPath = nextTargetPath.slice(0, -1);
      const list = nodeAtPath(nextDoc, listPath);
      const targetIndex = nextTargetPath[nextTargetPath.length - 1]!;
      const insertionIndex = targetIndex + (side === "after" ? 1 : 0);
      const referenceIndex = side === "after" || targetIndex === 0
        ? targetIndex
        : targetIndex - 1;
      const reference = list.child(referenceIndex);
      const targetKind = listItemKind(list, reference);
      selectedNode = listItemForKind(source, targetKind, sourceKind);
      nextDoc = insertNodeAtPath(nextDoc, listPath, insertionIndex, selectedNode);
    }
  } else {
    const targetIndex = nextTargetPath[0]!;
    const insertionIndex = side === "inside" && target.type === noteSchema.nodes.heading
      ? headingSectionEndIndex(nextDoc, targetIndex)
      : targetIndex + (side === "after" ? 1 : 0);
    const root = rootNodeForSource(source, sourceKind);
    selectedNode = root.selected;
    nextDoc = insertNodeAtPath(nextDoc, [], insertionIndex, root.node);
  }

  nextDoc = expandHeadingInDocument(nextDoc, expandHeading);
  return dispatchMovedDocument(state, dispatch, nextDoc, selectionAnchor, selectionHead);
}

export function moveRowToDocumentEnd(
  state: EditorState,
  dispatch: ((transaction: Transaction) => void) | undefined,
  sourcePosition: number,
  expandHeading: ProseMirrorNode | null = null,
): boolean {
  const source = state.doc.nodeAt(sourcePosition);
  if (!source) return false;
  const sourcePath = findNodePath(state.doc, source);
  if (!sourcePath || !isDraggableRowAtPath(state.doc, sourcePath)) return false;
  const selectionAnchor = {
    parent: state.selection.$anchor.parent,
    offset: state.selection.$anchor.parentOffset,
  };
  const selectionHead = {
    parent: state.selection.$head.parent,
    offset: state.selection.$head.parentOffset,
  };

  let nextDoc: ProseMirrorNode;
  let appended: ProseMirrorNode[];
  if (source.type === noteSchema.nodes.heading) {
    const start = sourcePath[0]!;
    const end = headingSectionEndIndex(state.doc, start);
    appended = [];
    for (let index = start; index < end; index += 1) appended.push(state.doc.child(index));
    const children: ProseMirrorNode[] = [];
    state.doc.forEach((child) => children.push(child));
    children.splice(start, end - start);
    nextDoc = copyWithChildren(state.doc, children);
  } else {
    let sourceKind: ListKind | null = null;
    if (source.type === noteSchema.nodes.list_item) {
      sourceKind = listItemKind(nodeAtPath(state.doc, sourcePath.slice(0, -1)), source);
    }
    nextDoc = removeRowAtPath(state.doc, sourcePath);
    appended = [rootNodeForSource(source, sourceKind).node];
  }
  nextDoc = insertNodesAtPath(nextDoc, [], nextDoc.childCount, appended);
  if (source.type !== noteSchema.nodes.heading) {
    nextDoc = expandHeadingInDocument(nextDoc, expandHeading);
  }
  return dispatchMovedDocument(
    state,
    dispatch,
    nextDoc,
    selectionAnchor,
    selectionHead,
  );
}

/** Resolve text selection to independent rows, including complete sections/subtrees. */
export function selectedDragRows(state: EditorState, grabbedPosition: number): number[] {
  const { doc, selection } = state;
  if (selection.empty) return [grabbedPosition];
  const candidates: number[] = [];
  doc.descendants((node, position, parent) => {
    if (!node.isTextblock) return;
    const start = position + 1;
    const end = start + node.content.size;
    if (selection.from > end || selection.to <= start) return;
    if (parent?.type === noteSchema.nodes.list_item) {
      const $pos = doc.resolve(position);
      candidates.push($pos.before($pos.depth));
    } else if (parent === doc) {
      candidates.push(position);
    }
  });
  // A handle outside the actual text selection retains single-row behavior.
  if (!candidates.includes(grabbedPosition)) return [grabbedPosition];
  return canonicalDragRows(doc, candidates);
}

function rowBlockEnd(doc: ProseMirrorNode, position: number, node: ProseMirrorNode): number {
  if (node.type !== noteSchema.nodes.heading) return position + node.nodeSize;
  return topLevelNodePosition(doc, headingSectionEndIndex(doc, doc.resolve(position).index()));
}

export function selectRowText(state: EditorState, position: number): Transaction {
  const { doc, tr } = state;
  const end = rowBlockEnd(doc, position, doc.nodeAt(position)!);
  // Keep the active end visible at the handle, even when the other end is folded.
  return closeHistory(tr).setSelection(TextSelection.between(doc.resolve(end), doc.resolve(position)));
}

function canonicalDragRows(doc: ProseMirrorNode, positions: readonly number[]): number[] {
  const result: number[] = [];
  let coveredTo = -1;
  for (const position of [...new Set(positions)].sort((a, b) => a - b)) {
    if (position < coveredTo) continue;
    const node = doc.nodeAt(position);
    const path = node && findNodePath(doc, node);
    if (!node || !path || !isDraggableRowAtPath(doc, path)) continue;
    coveredTo = rowBlockEnd(doc, position, node);
    result.push(position);
  }
  return result;
}

export function dragRanges(doc: ProseMirrorNode, positions: readonly number[]): DraggedSourceRange[] {
  return positions.flatMap((position) => {
    const node = doc.nodeAt(position)!;
    if (node.type !== noteSchema.nodes.heading) {
      return [{ from: position, to: position + node.nodeSize }];
    }
    const path = findNodePath(doc, node)!;
    const ranges: DraggedSourceRange[] = [];
    for (let index = path[0]!; index < headingSectionEndIndex(doc, path[0]!); index += 1) {
      const from = topLevelNodePosition(doc, index);
      ranges.push({ from, to: from + doc.child(index).nodeSize });
    }
    return ranges;
  });
}

/** Remove all sources in one tree traversal; retain a target even if its children change. */
function extractDragRows(doc: ProseMirrorNode, positions: readonly number[], targetPosition?: number) {
  const ranges = dragRanges(doc, positions);
  const starts = new Set(ranges.map((range) => range.from));
  const entries: { node: ProseMirrorNode; kind: ListKind | null }[] = [];
  let target: ProseMirrorNode | null = null;
  const visit = (node: ProseMirrorNode, position: number, parent: ProseMirrorNode | null): ProseMirrorNode | null => {
    if (starts.has(position)) {
      entries.push({ node, kind: node.type === noteSchema.nodes.list_item
        ? listItemKind(parent!, node) : null });
      return null;
    }
    const children: ProseMirrorNode[] = [];
    let changed = false;
    node.forEach((child, offset) => {
      const next = visit(child, position + 1 + offset, node);
      if (next) children.push(next);
      if (next !== child) changed = true;
    });
    if (changed && children.length === 0 && (
      node.type === noteSchema.nodes.bullet_list || node.type === noteSchema.nodes.ordered_list
    )) return null;
    const next = changed ? copyWithChildren(node, children) : node;
    if (position === targetPosition) target = next;
    return next;
  };
  return { doc: visit(doc, -1, null)!, entries, target: target as ProseMirrorNode | null };
}

export function deleteRows(
  state: EditorState,
  dispatch: ((transaction: Transaction) => void) | undefined,
  positions: readonly number[],
): boolean {
  const sources = canonicalDragRows(state.doc, positions);
  if (sources.length === 0) return false;
  let nextDoc = extractDragRows(state.doc, sources).doc;
  if (nextDoc.childCount === 0) nextDoc = noteSchema.nodes.doc.create(null, noteSchema.nodes.paragraph.create());
  return dispatchRowGroup(state, dispatch, nextDoc, false);
}

function dispatchRowGroup(
  state: EditorState,
  dispatch: ((transaction: Transaction) => void) | undefined,
  nextDoc: ProseMirrorNode,
  keepSelection: boolean,
): boolean {
  nextDoc = normalizeListDocument(nextDoc);
  if (nextDoc.eq(state.doc)) return false;
  if (!dispatch) return true;
  const changed = changedDocumentRange(state.doc, nextDoc);
  const tr = closeHistory(state.tr).replace(changed.from, changed.previousTo, nextDoc.slice(changed.from, changed.nextTo));
  if (keepSelection) {
    const anchor = textPositionFor(tr.doc, state.selection.$anchor.parent, state.selection.$anchor.parentOffset);
    const head = textPositionFor(tr.doc, state.selection.$head.parent, state.selection.$head.parentOffset);
    if (anchor !== null && head !== null) tr.setSelection(TextSelection.create(tr.doc, anchor, head));
  }
  dispatch(preserveViewportInHistory(tr.setMeta("rowDrag", true)));
  return true;
}

/** One extraction and insertion, with the same conversion rules as a single-row drag. */
export function moveRows(
  state: EditorState,
  dispatch: ((transaction: Transaction) => void) | undefined,
  positions: readonly number[],
  targetPosition: number | null,
  side: RowDropSide = "after",
  expandHeading: ProseMirrorNode | null = null,
): boolean {
  const sources = canonicalDragRows(state.doc, positions);
  if (sources.length === 0) return false;
  if (sources.length === 1) return targetPosition === null
    ? moveRowToDocumentEnd(state, dispatch, sources[0]!, expandHeading)
    : moveRow(state, dispatch, sources[0]!, targetPosition, side, expandHeading);
  const hasHeading = sources.some((position) => state.doc.nodeAt(position)?.type === noteSchema.nodes.heading);
  if (targetPosition !== null) {
    const target = state.doc.nodeAt(targetPosition);
    const path = target && findNodePath(state.doc, target);
    if (!target || !path || !isDraggableRowAtPath(state.doc, path)) return false;
    if (hasHeading && target.type !== noteSchema.nodes.heading) {
      const owner = headingOwnerIndex(state.doc, path);
      if (owner !== null) {
        targetPosition = topLevelNodePosition(state.doc, owner);
        side = "after";
      }
    }
    if (dragRanges(state.doc, sources).some(({ from, to }) => targetPosition! >= from && targetPosition! < to)) return false;
  }
  const extracted = extractDragRows(state.doc, sources, targetPosition ?? undefined);
  let nextDoc = extracted.doc;
  const target = extracted.target;
  const rootNodes = () => extracted.entries.map(({ node, kind }) => rootNodeForSource(node, kind).node);
  if (targetPosition === null) {
    nextDoc = insertNodesAtPath(nextDoc, [], nextDoc.childCount, rootNodes());
  } else {
    if (!target) return false;
    const path = findNodePath(nextDoc, target)!;
    if (hasHeading && target.type === noteSchema.nodes.list_item) {
      // Chapters remain top-level; split a root list, or use its outer boundary.
      const listPath = path.slice(0, -1);
      if (listPath.length === 1) {
        const list = nodeAtPath(nextDoc, listPath);
        const index = path[path.length - 1]! + (side === "after" ? 1 : 0);
        const before: ProseMirrorNode[] = [], after: ProseMirrorNode[] = [];
        list.forEach((child, _offset, childIndex) => (childIndex < index ? before : after).push(child));
        nextDoc = replaceNodeAtPathWithNodes(nextDoc, listPath, [
          ...(before.length ? [copyWithChildren(list, before)] : []), ...rootNodes(),
          ...(after.length ? [copyWithChildren(list, after)] : []),
        ]);
      } else nextDoc = insertNodesAtPath(nextDoc, [], path[0]! + (side === "after" ? 1 : 0), rootNodes());
    } else if (target.type === noteSchema.nodes.list_item) {
      const parent = nodeAtPath(nextDoc, path.slice(0, -1));
      const childIndex = side === "inside" ? lastNestedListIndex(target) : null;
      const listPath = side === "inside" && childIndex !== null ? [...path, childIndex] : path.slice(0, -1);
      const list = nodeAtPath(nextDoc, listPath);
      const index = side === "inside" ? list.childCount : path[path.length - 1]! + (side === "after" ? 1 : 0);
      const referenceIndex = side === "inside" ? list.childCount - 1 : Math.max(0, index - 1);
      const kind = side === "inside" && childIndex === null
        ? extracted.entries[0]!.kind ?? listItemKind(parent, target)
        : listItemKind(list, list.child(referenceIndex));
      const items = extracted.entries.map(({ node, kind: sourceKind }) => listItemForKind(node, kind, sourceKind));
      if (side === "inside" && childIndex === null) {
        nextDoc = insertNodeAtPath(nextDoc, path, target.childCount, copyWithChildren(listForKind(kind, items[0]!), items));
      } else nextDoc = insertNodesAtPath(nextDoc, listPath, index, items);
      if (side === "inside" && target.attrs.collapsed) {
        const updated = nodeAtPath(nextDoc, path);
        nextDoc = replaceNodeAtPath(nextDoc, path, updated.type.create({ ...updated.attrs, collapsed: false }, updated.content, updated.marks));
      }
    } else {
      if (side === "inside" && target.type !== noteSchema.nodes.heading) return false;
      const index = target.type === noteSchema.nodes.heading && (side === "inside" || (hasHeading && side === "after"))
        ? headingSectionEndIndex(nextDoc, path[0]!) : path[0]! + (side === "after" ? 1 : 0);
      nextDoc = insertNodesAtPath(nextDoc, [], index, rootNodes());
      if (side === "inside") nextDoc = expandHeadingInDocument(nextDoc, target);
    }
  }
  if (!hasHeading) nextDoc = expandHeadingInDocument(nextDoc, expandHeading);
  return dispatchRowGroup(state, dispatch, nextDoc, true);
}

export function topLevelNodePosition(root: ProseMirrorNode, index: number): number {
  let position = 0;
  for (let childIndex = 0; childIndex < index; childIndex += 1) {
    position += root.child(childIndex).nodeSize;
  }
  return position;
}
