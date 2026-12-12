import type { Node as ProseMirrorNode } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import { noteSchema } from "../schema";
import { lastNestedListIndex, findNodePath, headingSectionEndIndex, topLevelNodePosition } from "./transforms";

export interface RowDescriptor {
  node: ProseMirrorNode;
  position: number;
  dom: HTMLElement;
  header: HTMLElement;
}

export function rowPositionAt(view: EditorView, documentPosition: number): number | null {
  const position = Math.max(0, Math.min(documentPosition, view.state.doc.content.size));
  const $position = view.state.doc.resolve(position);
  for (let depth = $position.depth; depth > 0; depth -= 1) {
    if ($position.node(depth).type === noteSchema.nodes.list_item) {
      return $position.before(depth);
    }
  }
  if ($position.depth >= 1) {
    const node = $position.node(1);
    if (node.type === noteSchema.nodes.paragraph || node.type === noteSchema.nodes.heading) {
      return $position.before(1);
    }
  }
  return null;
}

function rowHeader(dom: HTMLElement, node: ProseMirrorNode): HTMLElement | null {
  if (node.type !== noteSchema.nodes.list_item) return dom;
  if (dom.classList.contains("task-list-item")) {
    return dom.querySelector<HTMLElement>(":scope > .task-content > p");
  }
  return Array.from(dom.children).find((child) => child.tagName === "P") as HTMLElement | undefined
    ?? null;
}

export function unshiftedVerticalRect(element: HTMLElement): { top: number; bottom: number } {
  const rect = element.getBoundingClientRect();
  const shift = Number.parseFloat(
    getComputedStyle(element).getPropertyValue("--editor-text-shift-y"),
  ) || 0;
  return { top: rect.top - shift, bottom: rect.bottom - shift };
}

export function rowHeaderVerticalRect(element: HTMLElement): { top: number; bottom: number } {
  return unshiftedVerticalRect(element);
}

export function draggedBlockVerticalRect(
  view: EditorView,
  row: RowDescriptor,
): { top: number; bottom: number } {
  const headerRect = rowHeaderVerticalRect(row.header);
  if (row.node.type === noteSchema.nodes.list_item) {
    return { top: headerRect.top, bottom: unshiftedVerticalRect(row.dom).bottom };
  }
  if (row.node.type !== noteSchema.nodes.heading) return headerRect;
  if (row.node.attrs.collapsed) return headerRect;

  const sourcePath = findNodePath(view.state.doc, row.node);
  if (!sourcePath) return headerRect;
  const lastIndex = headingSectionEndIndex(view.state.doc, sourcePath[0]!) - 1;
  const lastDom = view.nodeDOM(topLevelNodePosition(view.state.doc, lastIndex));
  if (!(lastDom instanceof HTMLElement)) return headerRect;
  return { top: headerRect.top, bottom: unshiftedVerticalRect(lastDom).bottom };
}

export function rowAt(view: EditorView, clientX: number, clientY: number): RowDescriptor | null {
  const editorRect = view.dom.getBoundingClientRect();
  const coordinates = view.posAtCoords({
    left: Math.max(editorRect.left + 2, Math.min(clientX, editorRect.right - 2)),
    top: clientY,
  });
  if (!coordinates) return null;
  const candidates = [coordinates.pos, coordinates.inside >= 0 ? coordinates.inside + 1 : -1];
  for (const candidate of candidates) {
    if (candidate < 0) continue;
    const position = rowPositionAt(view, candidate);
    if (position === null) continue;
    const row = rowAtPosition(view, position);
    if (row) return row;
  }
  return null;
}

export function rowAtPosition(view: EditorView, position: number): RowDescriptor | null {
  const node = view.state.doc.nodeAt(position);
  const dom = view.nodeDOM(position);
  if (!node || !(dom instanceof HTMLElement)) return null;
  const header = rowHeader(dom, node);
  return header ? { node, position, dom, header } : null;
}

export function firstVisibleChildRow(
  view: EditorView,
  row: RowDescriptor,
): RowDescriptor | null {
  if (row.node.type !== noteSchema.nodes.list_item || row.node.attrs.collapsed) return null;
  const childListIndex = lastNestedListIndex(row.node);
  if (childListIndex === null) return null;
  const childList = row.node.child(childListIndex);
  if (childList.childCount === 0) return null;

  let childListPosition = row.position + 1;
  for (let index = 0; index < childListIndex; index += 1) {
    childListPosition += row.node.child(index).nodeSize;
  }
  return rowAtPosition(view, childListPosition + 1);
}
