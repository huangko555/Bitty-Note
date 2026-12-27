import createLucideElement from "lucide/dist/esm/createElement.mjs";
import GripVertical from "lucide/dist/esm/icons/grip-vertical.mjs";
import Trash2 from "lucide/dist/esm/icons/trash-2.mjs";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import { closeHistory } from "prosemirror-history";
import { Plugin } from "prosemirror-state";
import {
  type RowDropSide, type DraggedSourceRange, deleteRows, findNodePath,
  draggedRowCount, pathStartsWith, listItemAncestorPaths,
  pathIsWithinDraggedBlock, moveRows, nodeAtPath, headingOwnerIndex, nodePositionAtPath,
  dragRanges, selectedDragRows, selectRowText, topLevelNodePosition,
} from "./drag/transforms";
import {
  type RowDescriptor, draggedBlockVerticalRect, rowPositionAt, firstVisibleChildRow,
  unshiftedVerticalRect, rowAtPosition, rowAt, rowHeaderVerticalRect,
} from "./drag/geometry";

export {
  type RowDropSide, deleteRow, deleteRows, moveRow, moveRows, moveRowToDocumentEnd, selectedDragRows,
} from "./drag/transforms";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";

import {
  autoScrollForPointer,
  POINTER_AUTO_SCROLL_EDGE_SIZE,
  preserveViewportDuring,
  revealDocumentRect,
  scrollForWheel,
} from "./editor-viewport";
import { documentTailAt } from "./editor-tail";
import { FOLD_HOVER_EVENT, type FoldHoverDetail } from "./folding";
import { noteSchema } from "./schema";
import { t } from "../i18n";

type DocumentEndAnchorEdge = "top" | "bottom";
const DRAG_THRESHOLD = 4;
const DELETE_TARGET_GAP = 180;
const DELETE_MIN_RIGHT_TRAVEL = 180;
const DELETE_TARGET_VIEWPORT_MARGIN = 8;
const DELETE_HINT_HORIZONTAL_PADDING = 8;
const DELETE_TARGET_ENTER_OVERLAP = 0.5;
const DELETE_TARGET_EXIT_OVERLAP = 0.25;
const DELETE_TARGET_ENTER_VERTICAL_DISTANCE = 18;
const DELETE_TARGET_EXIT_VERTICAL_DISTANCE = 26;
const FEEDBACK_LEFT_INSET = 3;
const FEEDBACK_RIGHT_INSET = 12;
const MIN_FEEDBACK_WIDTH = 24;

interface ActiveDocumentEndTarget {
  anchor: HTMLElement;
  edge: DocumentEndAnchorEdge;
  terminalRow: RowDescriptor | null;
  collapsedHeading: ProseMirrorNode | null;
}

class RowDragHandleView {
  private readonly host: HTMLElement;
  private readonly handle: HTMLButtonElement;
  private readonly highlight: HTMLDivElement;
  private readonly indicator: HTMLDivElement;
  private readonly insideIndicator: HTMLDivElement;
  private readonly preview: HTMLDivElement;
  private readonly previewText: HTMLSpanElement;
  private readonly previewMeta: HTMLSpanElement;
  private readonly deleteHint: HTMLSpanElement;
  private readonly deleteHintText: HTMLSpanElement;
  private readonly deleteTarget: HTMLDivElement;
  private hovered: RowDescriptor | null = null;
  private foldHovered: RowDescriptor | null = null;
  private source: RowDescriptor | null = null;
  private sourcePositions: number[] = [];
  private sourceDocument: ProseMirrorNode | null = null;

  private get hasHeadingSource(): boolean {
    return this.sourcePositions.some((position) => this.view.state.doc.nodeAt(position)?.type === noteSchema.nodes.heading);
  }
  private target: RowDescriptor | null = null;
  private side: RowDropSide = "after";
  private visualAnchor: HTMLElement | null = null;
  private endTarget: ActiveDocumentEndTarget | null = null;
  private reparentLevel: number | null = null;
  private startX = 0;
  private startY = 0;
  private pointerX = 0;
  private pointerY = 0;
  private moved = false;
  private activePointerId: number | null = null;
  private restoreEditorFocus = false;
  private finishing = false;
  private previewWidth = 0;
  private deleteTargetBounds: {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  } | null = null;

  constructor(
    private readonly view: EditorView,
    private readonly setDraggedSource: (ranges: DraggedSourceRange[]) => void,
    private readonly onSelect?: () => void,
  ) {
    this.host = view.dom.parentElement!;
    this.handle = document.createElement("button");
    this.handle.type = "button";
    this.handle.tabIndex = -1;
    this.handle.className = "block-drag-handle";
    this.handle.dataset.editorControl = "true";
    this.handle.title = t("dragRow");
    this.handle.setAttribute("aria-label", t("dragRow"));
    this.handle.setAttribute("contenteditable", "false");
    this.handle.append(createLucideElement(GripVertical, {
      class: "lucide-icon",
      "aria-hidden": "true",
    }));
    this.highlight = document.createElement("div");
    this.highlight.className = "block-row-handle-highlight";
    this.indicator = document.createElement("div");
    this.indicator.className = "block-drop-indicator";
    this.insideIndicator = document.createElement("div");
    this.insideIndicator.className = "block-drop-inside-indicator";
    this.preview = document.createElement("div");
    this.preview.className = "block-drag-preview";
    this.preview.setAttribute("aria-hidden", "true");
    const previewHandle = createLucideElement(GripVertical, {
      class: "lucide-icon block-drag-preview-handle",
      "aria-hidden": "true",
    });
    this.previewText = document.createElement("span");
    this.previewText.className = "block-drag-preview-text";
    this.previewMeta = document.createElement("span");
    this.previewMeta.className = "block-drag-preview-meta";
    this.deleteHint = document.createElement("span");
    this.deleteHint.className = "block-drag-delete-hint";
    this.deleteHintText = document.createElement("span");
    this.deleteHintText.className = "block-drag-delete-hint-text";
    this.deleteHintText.textContent = t("releaseToDelete");
    this.deleteHint.append(this.deleteHintText);
    this.preview.append(previewHandle, this.previewText, this.previewMeta, this.deleteHint);
    this.deleteTarget = document.createElement("div");
    this.deleteTarget.className = "block-delete-target";
    this.deleteTarget.setAttribute("aria-hidden", "true");
    this.deleteTarget.append(createLucideElement(Trash2, {
      class: "lucide-icon",
      "aria-hidden": "true",
    }));
    this.host.append(
      this.highlight,
      this.handle,
      this.indicator,
      this.insideIndicator,
      this.preview,
      this.deleteTarget,
    );

    this.host.addEventListener("pointermove", this.onHoverMove);
    this.host.addEventListener("pointerleave", this.onHoverLeave);
    this.host.addEventListener("scroll", this.onScroll, { passive: true });
    this.view.dom.addEventListener(FOLD_HOVER_EVENT, this.onFoldHover);
    this.handle.addEventListener("pointerenter", this.onHandleEnter);
    this.handle.addEventListener("pointerleave", this.onHandleLeave);
    this.handle.addEventListener("pointerdown", this.onDragStart);
    this.handle.addEventListener("wheel", this.onHandleWheel, { passive: false });
    this.handle.addEventListener("lostpointercapture", this.onLostPointerCapture);
  }

  update(): void {
    if (this.sourceDocument && this.sourceDocument !== this.view.state.doc) {
      this.finishDrag();
      return;
    }
    if (this.source) return;
    if (this.foldHovered) {
      if (!this.foldHovered.header.isConnected) {
        this.foldHovered = null;
        this.highlight.classList.remove("visible");
      } else {
        this.positionFoldHighlight(this.foldHovered);
        return;
      }
    }
    if (!this.hovered?.header.isConnected) {
      this.hide();
      return;
    }
    this.positionHandle(this.hovered);
    if (this.highlight.classList.contains("visible")) this.positionHighlight(this.hovered);
  }

  destroy(): void {
    this.clearHovered();
    window.removeEventListener("pointermove", this.onDragMove, true);
    window.removeEventListener("pointerup", this.onDragEnd, true);
    window.removeEventListener("pointercancel", this.onDragCancel, true);
    window.removeEventListener("blur", this.onWindowBlur);
    window.removeEventListener("keydown", this.onWindowKeyDown, true);
    this.host.removeEventListener("pointermove", this.onHoverMove);
    this.host.removeEventListener("pointerleave", this.onHoverLeave);
    this.host.removeEventListener("scroll", this.onScroll);
    this.view.dom.removeEventListener(FOLD_HOVER_EVENT, this.onFoldHover);
    this.handle.removeEventListener("pointerenter", this.onHandleEnter);
    this.handle.removeEventListener("pointerleave", this.onHandleLeave);
    this.handle.removeEventListener("pointerdown", this.onDragStart);
    this.handle.removeEventListener("wheel", this.onHandleWheel);
    this.handle.removeEventListener("lostpointercapture", this.onLostPointerCapture);
    this.highlight.remove();
    this.handle.remove();
    this.indicator.remove();
    this.insideIndicator.remove();
    this.preview.remove();
    this.deleteTarget.remove();
  }

  private readonly onHoverMove = (event: PointerEvent): void => {
    if (this.source) return;
    if (event.target instanceof Node && this.handle.contains(event.target)) return;
    if (documentTailAt(this.view, this.host, event.clientX, event.clientY)) {
      this.hide();
      return;
    }
    const row = rowAt(this.view, event.clientX, event.clientY);
    if (!row) {
      this.hide();
      return;
    }
    this.show(row);
  };

  private readonly onHoverLeave = (event: PointerEvent): void => {
    const enteredHandle = event.relatedTarget instanceof Node
      && this.handle.contains(event.relatedTarget);
    if (!this.source && !enteredHandle) this.hide();
  };

  private readonly onScroll = (): void => {
    if (this.source) {
      this.positionHandle(this.source);
      this.positionHighlight(this.source);
      if (this.target && this.reparentLevel !== null) {
        this.positionReparentTarget(this.target, this.reparentLevel);
      } else if (this.endTarget) {
        this.positionDocumentEndTarget(
          this.endTarget.anchor,
          this.endTarget.edge,
          this.endTarget.terminalRow,
          this.endTarget.collapsedHeading,
        );
      } else {
        this.positionDropTarget(this.target, this.side, this.visualAnchor);
      }
    } else if (this.foldHovered) {
      this.positionFoldHighlight(this.foldHovered);
    } else if (this.hovered) {
      this.positionHandle(this.hovered);
      if (this.highlight.classList.contains("visible")) this.positionHighlight(this.hovered);
    }
  };

  private readonly onFoldHover = (event: Event): void => {
    if (this.source) return;
    const { position, visible } = (event as CustomEvent<FoldHoverDetail>).detail;
    if (!visible) {
      this.foldHovered = null;
      this.highlight.classList.remove("visible", "is-fold-range");
      return;
    }
    const row = rowAtPosition(this.view, position);
    if (!row) return;
    if (row.node.attrs.collapsed) {
      this.foldHovered = null;
      this.highlight.classList.remove("visible", "is-fold-range");
      return;
    }
    this.foldHovered = row;
    this.positionFoldHighlight(row);
    this.highlight.classList.add("visible");
  };

  private readonly onHandleEnter = (): void => {
    if (!this.hovered) return;
    this.positionHighlight(this.hovered);
    this.highlight.classList.add("visible");
  };

  private readonly onHandleLeave = (): void => {
    if (!this.source) this.highlight.classList.remove("visible");
  };

  private readonly onDragStart = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.hovered || this.source) return;
    event.preventDefault();
    event.stopPropagation();
    this.source = this.hovered;
    this.sourcePositions = selectedDragRows(this.view.state, this.source.position);
    this.sourceDocument = this.view.state.doc;
    this.activePointerId = event.pointerId;
    this.startX = event.clientX;
    this.startY = event.clientY;
    this.pointerX = event.clientX;
    this.pointerY = event.clientY;
    this.moved = false;
    this.restoreEditorFocus = this.view.hasFocus();
    this.positionHighlight(this.source);
    this.highlight.classList.add("visible");
    try {
      this.handle.setPointerCapture(event.pointerId);
    } catch {
      // Window-level events still provide a safe drag path when capture is unavailable.
    }
    window.addEventListener("pointermove", this.onDragMove, true);
    window.addEventListener("pointerup", this.onDragEnd, true);
    window.addEventListener("pointercancel", this.onDragCancel, true);
    window.addEventListener("blur", this.onWindowBlur);
    window.addEventListener("keydown", this.onWindowKeyDown, true);
    window.addEventListener("resize", this.onWindowResize);
  };

  private withinClickDistance(event: PointerEvent): boolean {
    return Math.hypot(event.clientX - this.startX, event.clientY - this.startY) < DRAG_THRESHOLD;
  }

  private readonly onDragMove = (event: PointerEvent): void => {
    if (!this.source || event.pointerId !== this.activePointerId) return;
    if (!this.moved) {
      if (this.withinClickDistance(event)) return;
      this.moved = true;
      this.showDraggedSource();
      this.showPreview(this.source, this.startX, this.startY);
      this.prepareDeleteTarget();
      this.handle.classList.add("is-dragging");
    }
    this.pointerX = event.clientX;
    this.pointerY = event.clientY;
    this.positionPreview(event.clientX, event.clientY);
    this.updateDeleteTarget(event.clientX, event.clientY);
    if (this.deleteTarget.classList.contains("is-armed")) {
      this.positionDropTarget(null, "after");
      return;
    }
    const hostRect = this.host.getBoundingClientRect();
    let endZone = documentTailAt(this.view, this.host, event.clientX, event.clientY);
    const documentEndIsSettled = Boolean(
      endZone
      && event.clientY > hostRect.bottom - POINTER_AUTO_SCROLL_EDGE_SIZE
      && endZone.element.getBoundingClientRect().bottom
        <= hostRect.bottom - POINTER_AUTO_SCROLL_EDGE_SIZE,
    );
    if (!documentEndIsSettled) {
      autoScrollForPointer(this.host, event.clientY);
      endZone = documentTailAt(this.view, this.host, event.clientX, event.clientY);
    }

    if (endZone) {
      const collapsedHeading = endZone.kind === "collapsed-heading"
        ? this.view.state.doc.nodeAt(endZone.collapsedHeadingPosition)
        : null;
      const terminalRowPosition = endZone.kind === "blank"
        ? rowPositionAt(this.view, endZone.terminalBlankSelectionPosition)
        : null;
      const terminalRow = terminalRowPosition === null
        ? null
        : rowAtPosition(this.view, terminalRowPosition);
      this.positionDocumentEndTarget(
        endZone.element,
        "top",
        terminalRow,
        collapsedHeading,
      );
      return;
    }

    const insertTarget = this.rowInsertTarget(event.clientX, event.clientY);
    if (insertTarget) {
      if (insertTarget.position >= this.view.state.doc.content.size) {
        this.positionDocumentEndTarget(insertTarget.button);
      } else {
        const insertRow = rowAtPosition(this.view, insertTarget.position);
        if (insertRow?.node.type === noteSchema.nodes.heading) {
          this.positionDropTarget(insertRow, "before", insertTarget.button);
        } else {
          this.positionDropTarget(null, "after");
        }
      }
      return;
    }

    let row = rowAt(this.view, event.clientX, event.clientY);
    if (row?.node === this.source.node) {
      const reparent = this.reparentTarget(event.clientX, event.clientY);
      if (reparent) {
        this.positionReparentTarget(reparent.row, reparent.desiredLevel);
      } else {
        this.positionDropTarget(null, "after");
      }
      return;
    }
    if (!row) {
      const endAnchor = this.lastContentAnchor(event.clientX, event.clientY);
      if (endAnchor) {
        this.positionDocumentEndTarget(endAnchor, "bottom");
        return;
      }
      this.positionDropTarget(null, "after");
      return;
    }
    const sourcePath = findNodePath(this.view.state.doc, this.source.node);
    const targetPath = findNodePath(this.view.state.doc, row.node);
    if (sourcePath && targetPath && pathIsWithinDraggedBlock(
      this.view.state.doc,
      sourcePath,
      targetPath,
    )) {
      this.positionDropTarget(null, "after");
      return;
    }
    if (
      sourcePath
      && targetPath
      && this.hasHeadingSource
      && row.node.type !== noteSchema.nodes.heading
    ) {
      const ownerIndex = headingOwnerIndex(this.view.state.doc, targetPath);
      if (ownerIndex !== null) {
        row = rowAtPosition(
          this.view,
          topLevelNodePosition(this.view.state.doc, ownerIndex),
        );
        if (!row) {
          this.positionDropTarget(null, "after");
          return;
        }
        this.positionDropTarget(row, "after", row.header);
        return;
      }
    }
    const headerRect = rowHeaderVerticalRect(row.header);
    const lineHeight = Number.parseFloat(getComputedStyle(row.header).lineHeight) || 21;
    let side: RowDropSide;
    if (
      !this.hasHeadingSource
      && (row.node.type === noteSchema.nodes.list_item
        || row.node.type === noteSchema.nodes.heading)
    ) {
      const hitHeight = Math.max(lineHeight, headerRect.bottom - headerRect.top);
      const relativeY = (event.clientY - headerRect.top) / hitHeight;
      side = relativeY < 0.25 ? "before" : relativeY > 0.75 ? "after" : "inside";
    } else {
      side = event.clientY < headerRect.top + lineHeight / 2 ? "before" : "after";
    }
    if (!this.hasHeadingSource && side === "after") {
      const firstChild = firstVisibleChildRow(this.view, row);
      if (firstChild) {
        this.positionDropTarget(firstChild, "before", firstChild.header);
        return;
      }
    }
    this.positionDropTarget(row, side, row.header);
  };

  private readonly onHandleWheel = (event: WheelEvent): void => {
    if (event.deltaY === 0) return;
    scrollForWheel(this.host, event.deltaY, event.deltaMode);
    event.preventDefault();
    event.stopPropagation();
  };

  private readonly onDragEnd = (event: PointerEvent): void => {
    if (!this.source || event.pointerId !== this.activePointerId) return;
    const sourcePositions = this.sourcePositions;
    const { position: sourcePosition, node: sourceNode } = this.source;
    const endTarget = this.endTarget;
    const targetRow = endTarget?.terminalRow ?? this.target;
    const targetPosition = targetRow?.position;
    const side = endTarget ? "after" : this.side;
    const pointerX = event.clientX;
    const pointerY = event.clientY;
    const restoreEditorFocus = this.restoreEditorFocus;
    this.updateDeleteTarget(pointerX, pointerY);
    const shouldSelect = !this.moved && this.withinClickDistance(event);
    const shouldDelete = this.moved && this.deleteTarget.classList.contains("is-armed");
    const hasMoveTarget = targetPosition !== undefined || endTarget !== null;
    const shouldMove = hasMoveTarget && this.moved && !shouldDelete;

    // End pointer capture before changing the editor DOM. WebView otherwise may
    // reconcile the old native caret after ProseMirror has rendered the move.
    this.finishDrag(event.pointerId);
    if (shouldSelect) {
      preserveViewportDuring(this.host, () => {
        this.view.dispatch(selectRowText(this.view.state, sourcePosition));
        this.view.focus();
        this.onSelect?.();
      });
    } else if (shouldDelete) {
      preserveViewportDuring(this.host, () => {
        deleteRows(this.view.state, this.view.dispatch, sourcePositions);
      });
    } else if (shouldMove) {
      const moved = preserveViewportDuring(this.host, () => endTarget
        ? endTarget.terminalRow
          ? moveRows(
            this.view.state,
            this.view.dispatch,
            sourcePositions,
            endTarget.terminalRow.position,
            "after",
            endTarget.collapsedHeading,
          )
          : moveRows(
            this.view.state,
            this.view.dispatch,
            sourcePositions,
            null,
            "after",
            endTarget.collapsedHeading,
          )
        : moveRows(
          this.view.state,
          this.view.dispatch,
          sourcePositions,
          targetPosition!,
          side,
        ));
      if (moved) {
        revealDocumentRect(
          this.host,
          () => this.droppedBlockRect(sourceNode),
          this.viewportBottomInset(),
        );
      }
    }
    if (restoreEditorFocus && !this.view.hasFocus()) {
      preserveViewportDuring(this.host, () => this.view.focus());
    }

    const hostRect = this.host.getBoundingClientRect();
    if (
      pointerX >= hostRect.left
      && pointerX <= hostRect.right
      && pointerY >= hostRect.top
      && pointerY <= hostRect.bottom
    ) {
      if (!documentTailAt(this.view, this.host, pointerX, pointerY)) {
        const row = rowAt(this.view, pointerX, pointerY);
        if (row) this.show(row);
      }
    }
  };

  private readonly onDragCancel = (event: PointerEvent): void => {
    if (event.pointerId === this.activePointerId) this.finishDrag(event.pointerId);
  };

  private readonly onLostPointerCapture = (): void => {
    if (this.source && !this.finishing) this.finishDrag();
  };

  private readonly onWindowBlur = (): void => {
    if (this.source) this.finishDrag();
  };

  private readonly onWindowKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && this.source) this.finishDrag();
  };

  private readonly onWindowResize = (): void => {
    if (!this.source || !this.deleteTarget.classList.contains("is-armed")) return;
    this.updateDeleteHintPlacement(this.pointerX, this.pointerY);
  };

  private finishDrag(pointerId: number | null = this.activePointerId): void {
    if (this.finishing) return;
    this.finishing = true;
    try {
      this.handle.classList.remove("is-dragging");
      window.removeEventListener("pointermove", this.onDragMove, true);
      window.removeEventListener("pointerup", this.onDragEnd, true);
      window.removeEventListener("pointercancel", this.onDragCancel, true);
      window.removeEventListener("blur", this.onWindowBlur);
      window.removeEventListener("keydown", this.onWindowKeyDown, true);
      window.removeEventListener("resize", this.onWindowResize);
      if (pointerId !== null && this.handle.hasPointerCapture(pointerId)) {
        try {
          this.handle.releasePointerCapture(pointerId);
        } catch {
          // Capture may already have been released by the WebView.
        }
      }
    } finally {
      this.activePointerId = null;
      this.restoreEditorFocus = false;
      this.source = null;
      this.sourcePositions = [];
      this.sourceDocument = null;
      this.target = null;
      this.visualAnchor = null;
      this.endTarget = null;
      this.reparentLevel = null;
      this.indicator.classList.remove("visible");
      this.insideIndicator.classList.remove("visible");
      this.setDeleteArmed(false);
      this.deleteTarget.classList.remove("visible");
      this.deleteTarget.style.left = "";
      this.deleteTarget.style.top = "";
      this.previewWidth = 0;
      this.deleteTargetBounds = null;
      this.preview.classList.remove("visible");
      this.highlight.classList.remove("visible");
      if (this.moved) this.setDraggedSource([]);
      this.hide();
      this.finishing = false;
    }
  }

  private show(row: RowDescriptor): void {
    if (this.hovered?.node !== row.node) {
      this.clearHovered();
      this.hovered = row;
    } else {
      this.hovered = row;
    }
    this.positionHandle(row);
  }

  private hide(): void {
    this.clearHovered();
    this.handle.classList.remove("visible");
  }

  private clearHovered(): void {
    if (!this.foldHovered) this.highlight.classList.remove("visible");
    this.hovered = null;
  }

  private positionHandle(row: RowDescriptor): void {
    const hostRect = this.host.getBoundingClientRect();
    const headerRect = rowHeaderVerticalRect(row.header);
    const lineHeight = Number.parseFloat(getComputedStyle(row.header).lineHeight) || 21;
    this.handle.style.left = `${hostRect.left + FEEDBACK_LEFT_INSET}px`;
    this.handle.style.top = `${headerRect.top + Math.max(0, (lineHeight - 22) / 2)}px`;
    if (headerRect.bottom < hostRect.top || headerRect.top > hostRect.bottom) {
      this.handle.classList.remove("visible");
      const blockRect = this.source ? draggedBlockVerticalRect(this.view, row) : headerRect;
      if (blockRect.bottom < hostRect.top || blockRect.top > hostRect.bottom) {
        this.highlight.classList.remove("visible");
      } else if (this.source) {
        this.highlight.classList.add("visible");
      }
      return;
    }
    this.handle.classList.add("visible");
    if (this.source) this.highlight.classList.add("visible");
  }

  private showPreview(row: RowDescriptor, clientX: number, clientY: number): void {
    const path = findNodePath(this.view.state.doc, row.node);
    const count = this.sourcePositions.reduce((total, position) => {
      const sourcePath = findNodePath(this.view.state.doc, this.view.state.doc.nodeAt(position)!);
      return total + (sourcePath ? draggedRowCount(this.view.state.doc, sourcePath) : 1);
    }, 0) || (path ? draggedRowCount(this.view.state.doc, path) : 1);
    this.deleteHintText.textContent = count > 1 ? t("releaseToDeleteItems", { count }) : t("releaseToDelete");
    const additionalCount = Math.max(0, count - 1);
    const headerNode = row.node.type === noteSchema.nodes.list_item
      ? row.node.firstChild
      : row.node;
    const text = headerNode?.textContent.trim() || t("dragPreviewEmpty");
    this.previewText.textContent = text;
    this.previewText.style.width = "";
    if (this.sourcePositions.length > 1) {
      this.previewMeta.textContent = t("dragSelectedItems", { count });
    } else if (row.node.type === noteSchema.nodes.heading && additionalCount > 0) {
      this.previewMeta.textContent = t("dragPreviewSection", { count: additionalCount });
    } else if (additionalCount > 0) {
      this.previewMeta.textContent = t("dragPreviewItems", { count: additionalCount });
    } else {
      this.previewMeta.textContent = "";
    }
    this.preview.classList.add("visible");
    this.truncatePreviewText(text);
    this.positionPreview(clientX, clientY);
  }

  private showDraggedSource(): void {
    if (!this.source) return;
    const ranges = dragRanges(this.view.state.doc, this.sourcePositions);
    this.setDraggedSource(ranges);
  }

  private truncatePreviewText(text: string): void {
    const availableWidth = this.previewText.clientWidth;
    if (availableWidth <= 0 || this.previewText.scrollWidth <= availableWidth) return;

    this.previewText.style.width = `${availableWidth}px`;
    const characters = Array.from(text);
    let low = 0;
    let high = characters.length;
    while (low < high) {
      const length = Math.ceil((low + high) / 2);
      this.previewText.textContent = `${characters.slice(0, length).join("")}...`;
      if (this.previewText.scrollWidth <= availableWidth) low = length;
      else high = length - 1;
    }
    this.previewText.textContent = `${characters.slice(0, low).join("")}...`;
  }

  private positionPreview(clientX: number, clientY: number): void {
    this.preview.style.left = `${clientX - 4}px`;
    this.preview.style.top = `${clientY - 18}px`;
  }

  private positionHighlight(row: RowDescriptor): void {
    this.highlight.classList.remove("is-fold-range");
    const hostRect = this.host.getBoundingClientRect();
    const positions = this.source ? this.sourcePositions : selectedDragRows(this.view.state, row.position);
    const rects = positions.map((position) => rowAtPosition(this.view, position))
      .filter((entry): entry is RowDescriptor => entry !== null)
      .map((entry) => draggedBlockVerticalRect(this.view, entry));
    const blockRect = { top: Math.min(...rects.map((rect) => rect.top)), bottom: Math.max(...rects.map((rect) => rect.bottom)) };
    const left = hostRect.left + FEEDBACK_LEFT_INSET;
    const top = Math.max(hostRect.top, blockRect.top - 2);
    const right = hostRect.right - FEEDBACK_RIGHT_INSET;
    const bottom = Math.min(hostRect.bottom, blockRect.bottom + 2);
    this.setHighlightRect(left, top, right, bottom);
  }

  private positionFoldHighlight(row: RowDescriptor): void {
    this.highlight.classList.add("is-fold-range");
    const hostRect = this.host.getBoundingClientRect();
    const headerRect = rowHeaderVerticalRect(row.header);
    const blockRect = draggedBlockVerticalRect(this.view, row);
    const toggleBottom = row.header.querySelector<HTMLElement>(".fold-toggle")
      ?.getBoundingClientRect().bottom ?? headerRect.bottom;
    const left = this.insideFeedbackLeft(row, hostRect);
    const top = Math.max(hostRect.top, headerRect.bottom, toggleBottom);
    const right = Math.min(
      hostRect.right - FEEDBACK_RIGHT_INSET,
      row.header.getBoundingClientRect().right,
    );
    const bottom = Math.min(hostRect.bottom, blockRect.bottom + 2);
    this.setHighlightRect(left, top, right, bottom);
  }

  private setHighlightRect(left: number, top: number, right: number, bottom: number): void {
    this.highlight.style.left = `${left}px`;
    this.highlight.style.top = `${top}px`;
    this.highlight.style.width = `${Math.max(MIN_FEEDBACK_WIDTH, right - left)}px`;
    this.highlight.style.height = `${Math.max(0, bottom - top)}px`;
  }

  private positionDropTarget(
    row: RowDescriptor | null,
    side: RowDropSide,
    visualAnchor: HTMLElement | null = row?.header ?? null,
  ): void {
    const effectiveVisualAnchor = row?.node.type === noteSchema.nodes.heading
      && side === "before"
      ? this.headingInsertButton(row) ?? visualAnchor
      : visualAnchor;
    this.target = row;
    this.side = side;
    this.visualAnchor = effectiveVisualAnchor;
    this.endTarget = null;
    this.reparentLevel = null;
    this.indicator.classList.remove("visible");
    this.insideIndicator.classList.remove("visible");
    if (!row) {
      return;
    }
    if (
      this.source
      && !moveRows(
        this.view.state,
        undefined,
        this.sourcePositions,
        row.position,
        side,
      )
    ) {
      this.target = null;
      return;
    }
    const hostRect = this.host.getBoundingClientRect();
    const headerRect = rowHeaderVerticalRect(row.header);
    if (side === "inside") {
      const left = this.insideFeedbackLeft(row, hostRect);
      const top = Math.max(hostRect.top, headerRect.top - 3);
      const right = hostRect.right - FEEDBACK_RIGHT_INSET;
      const bottom = Math.min(
        hostRect.bottom,
        draggedBlockVerticalRect(this.view, row).bottom + 3,
      );
      this.insideIndicator.style.left = `${left}px`;
      this.insideIndicator.style.top = `${top}px`;
      this.insideIndicator.style.width = `${Math.max(MIN_FEEDBACK_WIDTH, right - left)}px`;
      this.insideIndicator.style.height = `${Math.max(0, bottom - top)}px`;
      this.insideIndicator.classList.add("visible");
      return;
    }
    const visualRect = effectiveVisualAnchor === row.header
      ? rowHeaderVerticalRect(row.header)
      : unshiftedVerticalRect(effectiveVisualAnchor ?? row.header);
    const top = side === "before"
      ? visualRect.top
      : this.hasHeadingSource
        && row.node.type === noteSchema.nodes.heading
        ? draggedBlockVerticalRect(this.view, row).bottom
        : visualRect.bottom;
    const left = this.dropIndicatorLeft(row);
    this.showDropIndicator(left, top, hostRect.right - FEEDBACK_RIGHT_INSET);
  }

  private headingInsertButton(row: RowDescriptor): HTMLElement | null {
    const previous = row.dom.previousElementSibling;
    return previous instanceof HTMLElement
      && previous.classList.contains("row-insert-button")
      ? previous
      : null;
  }

  private rowInsertTarget(
    clientX: number,
    clientY: number,
  ): { button: HTMLElement; position: number } | null {
    const hostRect = this.host.getBoundingClientRect();
    const buttons = Array.from(
      this.view.dom.querySelectorAll<HTMLElement>(".row-insert-button"),
    );
    for (const button of buttons) {
      if (button.classList.contains("is-terminal")) continue;
      const rect = button.getBoundingClientRect();
      const horizontalHit = clientX >= hostRect.left && clientX <= hostRect.right;
      const verticalHit = clientY >= rect.top && clientY <= rect.bottom;
      if (!horizontalHit || !verticalHit) continue;
      try {
        return { button, position: this.view.posAtDOM(button, 0) };
      } catch {
        return null;
      }
    }
    return null;
  }

  private dropIndicatorLeft(row: RowDescriptor | null): number {
    const editorRect = this.view.dom.getBoundingClientRect();
    if (
      this.source
      && !this.hasHeadingSource
      && row?.node.type === noteSchema.nodes.list_item
    ) {
      return this.listFeedbackLeft(row);
    }
    return editorRect.left;
  }

  private showDropIndicator(left: number, top: number, right: number): void {
    this.indicator.style.left = `${left}px`;
    this.indicator.style.top = `${top - 1}px`;
    this.indicator.style.width = `${Math.max(MIN_FEEDBACK_WIDTH, right - left)}px`;
    this.indicator.classList.add("visible");
  }

  private listFeedbackLeft(row: RowDescriptor): number {
    const list = row.dom.parentElement;
    if (list instanceof HTMLElement && (list.tagName === "UL" || list.tagName === "OL")) {
      const listBounds = list.getBoundingClientRect();
      if (listBounds.width > 0) return listBounds.left;
    }
    const headerLeft = row.header.getBoundingClientRect().left;
    const fontSize = Number.parseFloat(getComputedStyle(row.header).fontSize) || 16;
    return headerLeft - fontSize * 1.9;
  }

  private insideFeedbackLeft(row: RowDescriptor, hostRect: DOMRect): number {
    const headerBounds = row.header.getBoundingClientRect();
    const rowBounds = row.dom.getBoundingClientRect();
    const contentLeft = row.node.type === noteSchema.nodes.list_item
      ? this.listFeedbackLeft(row)
      : Math.min(rowBounds.left, headerBounds.left) - 8;
    return Math.max(hostRect.left + FEEDBACK_LEFT_INSET, contentLeft);
  }

  private droppedBlockRect(
    source: ProseMirrorNode,
  ): { top: number; bottom: number } | null {
    const stableNodes = source.type === noteSchema.nodes.list_item && source.firstChild
      ? [source, source.firstChild]
      : [source];
    for (const stableNode of stableNodes) {
      const path = findNodePath(this.view.state.doc, stableNode);
      if (!path) continue;
      const nodePosition = nodePositionAtPath(this.view.state.doc, path);
      const rowPosition = rowPositionAt(this.view, nodePosition + 1) ?? nodePosition;
      const row = rowAtPosition(this.view, rowPosition);
      if (row) return draggedBlockVerticalRect(this.view, row);
    }
    return null;
  }

  private viewportBottomInset(): number {
    const toolbar = this.host.parentElement?.querySelector<HTMLElement>(
      ":scope > .format-toolbar.visible",
    );
    return toolbar?.getBoundingClientRect().height ?? 0;
  }

  private positionDocumentEndTarget(
    anchor: HTMLElement,
    edge: DocumentEndAnchorEdge = "top",
    terminalRow: RowDescriptor | null = null,
    collapsedHeading: ProseMirrorNode | null = null,
  ): void {
    this.target = null;
    this.side = "after";
    this.visualAnchor = null;
    this.endTarget = { anchor, edge, terminalRow, collapsedHeading };
    this.reparentLevel = null;
    this.indicator.classList.remove("visible");
    this.insideIndicator.classList.remove("visible");
    const valid = Boolean(this.source && (terminalRow
      ? moveRows(
        this.view.state,
        undefined,
        this.sourcePositions,
        terminalRow.position,
        "after",
        collapsedHeading,
      )
      : moveRows(
        this.view.state,
        undefined,
        this.sourcePositions,
        null,
        "after",
        collapsedHeading,
      )));
    if (!valid) {
      this.endTarget = null;
      return;
    }
    const hostRect = this.host.getBoundingClientRect();
    const anchorRect = anchor.getBoundingClientRect();
    const top = edge === "top" && terminalRow
      ? rowHeaderVerticalRect(terminalRow.header).bottom
      : edge === "top" ? anchorRect.top : anchorRect.bottom;
    const left = this.dropIndicatorLeft(null);
    this.showDropIndicator(left, top, hostRect.right - FEEDBACK_RIGHT_INSET);
  }

  private lastContentAnchor(clientX: number, clientY: number): HTMLElement | null {
    const hostRect = this.host.getBoundingClientRect();
    if (clientX < hostRect.left || clientX > hostRect.right) return null;
    const children = Array.from(this.view.dom.children).reverse();
    for (const child of children) {
      if (
        !(child instanceof HTMLElement)
        || child.dataset.editorControl === "true"
      ) {
        continue;
      }
      const rect = child.getBoundingClientRect();
      if (rect.height <= 0) continue;
      return clientY >= rect.bottom ? child : null;
    }
    return null;
  }

  private reparentTarget(
    clientX: number,
    clientY: number,
  ): { row: RowDescriptor; desiredLevel: number } | null {
    if (!this.source || this.source.node.type !== noteSchema.nodes.list_item) return null;
    const lastSource = this.view.state.doc.nodeAt(this.sourcePositions[this.sourcePositions.length - 1]!)!;
    const sourcePath = findNodePath(this.view.state.doc, lastSource);
    if (!sourcePath || lastSource.type !== noteSchema.nodes.list_item) return null;
    // The special leftward gesture has one indentation origin only for siblings.
    if (this.sourcePositions.some((position) => {
      const path = findNodePath(this.view.state.doc, this.view.state.doc.nodeAt(position)!);
      return !path || path.length !== sourcePath.length
        || !pathStartsWith(path, sourcePath.slice(0, -1));
    })) return null;
    const parentList = nodeAtPath(this.view.state.doc, sourcePath.slice(0, -1));
    const sourceIndex = sourcePath[sourcePath.length - 1]!;
    if (sourceIndex !== parentList.childCount - 1) return null;

    const ancestorPaths = listItemAncestorPaths(this.view.state.doc, sourcePath);
    const currentLevel = ancestorPaths.length - 1;
    if (currentLevel <= 0) return null;
    const sourceBounds = this.source.header.getBoundingClientRect();
    if (clientY < (sourceBounds.top + sourceBounds.bottom) / 2) return null;

    const parentPath = ancestorPaths[currentLevel - 1]!;
    const parentRow = rowAtPosition(
      this.view,
      nodePositionAtPath(this.view.state.doc, parentPath),
    );
    if (!parentRow) return null;
    const measuredIndent = sourceBounds.left - parentRow.header.getBoundingClientRect().left;
    const fontSize = Number.parseFloat(getComputedStyle(this.view.dom).fontSize) || 16;
    const indentPerLevel = measuredIndent > 0 ? measuredIndent : fontSize * 1.9;
    const baseLeft = sourceBounds.left - currentLevel * indentPerLevel;
    if (clientX >= baseLeft + currentLevel * indentPerLevel) return null;

    const desiredLevel = Math.max(Math.floor((clientX - baseLeft) / indentPerLevel), 0);
    if (desiredLevel >= currentLevel) return null;
    const targetPath = ancestorPaths[desiredLevel]!;
    const row = rowAtPosition(
      this.view,
      nodePositionAtPath(this.view.state.doc, targetPath),
    );
    return row ? { row, desiredLevel } : null;
  }

  private positionReparentTarget(row: RowDescriptor, desiredLevel: number): void {
    this.positionDropTarget(row, "after");
    if (!this.source) return;
    const hostRect = this.host.getBoundingClientRect();
    const left = this.listFeedbackLeft(row);
    const top = unshiftedVerticalRect(this.source.header).bottom;
    this.showDropIndicator(left, top, hostRect.right - FEEDBACK_RIGHT_INSET);
    this.reparentLevel = desiredLevel;
  }

  private prepareDeleteTarget(): void {
    const previewBounds = this.preview.getBoundingClientRect();
    this.previewWidth = previewBounds.width || this.preview.offsetWidth;
    if (this.previewWidth <= 0) {
      this.deleteTargetBounds = null;
      return;
    }
    const previewHeight = previewBounds.height || this.preview.offsetHeight || 36;
    const targetWidth = this.deleteTarget.offsetWidth
      || this.deleteTarget.getBoundingClientRect().width
      || 44;
    const targetHeight = this.deleteTarget.offsetHeight
      || this.deleteTarget.getBoundingClientRect().height
      || 44;
    const shell = this.host.closest(".app-shell");
    const titleBar = shell?.querySelector<HTMLElement>(":scope > .title-bar");
    const toolbar = this.host.parentElement?.querySelector<HTMLElement>(
      ":scope > .format-toolbar.visible:not(.is-unavailable)",
    );
    const minimumTop = titleBar
      ? titleBar.getBoundingClientRect().bottom + DELETE_TARGET_VIEWPORT_MARGIN
      : DELETE_TARGET_VIEWPORT_MARGIN;
    const lowerBoundary = toolbar
      ? toolbar.getBoundingClientRect().top
      : window.innerHeight;
    const maximumTop = Math.max(
      minimumTop,
      lowerBoundary - targetHeight - DELETE_TARGET_VIEWPORT_MARGIN,
    );
    const desiredLeft = previewBounds.left + this.previewWidth + DELETE_TARGET_GAP;
    const maximumLeft = Math.max(
      DELETE_TARGET_VIEWPORT_MARGIN,
      window.innerWidth - targetWidth - DELETE_TARGET_VIEWPORT_MARGIN,
    );
    const left = Math.round(Math.min(Math.max(
      desiredLeft,
      DELETE_TARGET_VIEWPORT_MARGIN,
    ), maximumLeft));
    const top = Math.round(Math.min(Math.max(
      previewBounds.top + (previewHeight - targetHeight) / 2,
      minimumTop,
    ), maximumTop));
    this.deleteTarget.style.left = `${left}px`;
    this.deleteTarget.style.top = `${top}px`;
    this.deleteTargetBounds = {
      left,
      top,
      right: left + targetWidth,
      bottom: top + targetHeight,
      width: targetWidth,
      height: targetHeight,
    };
  }

  private setDeleteArmed(armed: boolean): void {
    this.deleteTarget.classList.toggle("is-armed", armed);
    this.preview.classList.toggle("is-delete-armed", armed);
    if (!armed) {
      this.preview.classList.remove("is-delete-hint-above");
      this.deleteHintText.style.removeProperty("--delete-hint-text-offset-x");
    }
  }

  private updateDeleteHintPlacement(clientX: number, clientY: number): void {
    const toolbar = this.host.parentElement?.querySelector<HTMLElement>(
      ":scope > .format-toolbar.visible:not(.is-unavailable)",
    );
    const lowerBoundary = toolbar
      ? toolbar.getBoundingClientRect().top
      : window.innerHeight;
    this.preview.classList.toggle(
      "is-delete-hint-above",
      clientY + 18 + 38 > lowerBoundary - DELETE_TARGET_VIEWPORT_MARGIN,
    );

    const hintWidth = this.deleteHint.offsetWidth
      || this.deleteHint.getBoundingClientRect().width;
    const textWidth = this.deleteHintText.offsetWidth
      || this.deleteHintText.getBoundingClientRect().width;
    if (hintWidth <= 0 || textWidth <= 0) {
      this.deleteHintText.style.removeProperty("--delete-hint-text-offset-x");
      return;
    }

    const hintLeft = clientX - 4 + (this.previewWidth - hintWidth) / 2;
    const centeredTextLeft = hintLeft + (hintWidth - textWidth) / 2;
    const minimumCardOffset = hintLeft + DELETE_HINT_HORIZONTAL_PADDING
      - centeredTextLeft;
    const maximumCardOffset = hintLeft + hintWidth - DELETE_HINT_HORIZONTAL_PADDING
      - (centeredTextLeft + textWidth);
    if (minimumCardOffset > maximumCardOffset) {
      this.deleteHintText.style.setProperty("--delete-hint-text-offset-x", "0px");
      return;
    }

    const minimumViewportOffset = DELETE_TARGET_VIEWPORT_MARGIN - centeredTextLeft;
    const maximumViewportOffset = window.innerWidth - DELETE_TARGET_VIEWPORT_MARGIN
      - (centeredTextLeft + textWidth);
    const preferredOffset = minimumViewportOffset <= maximumViewportOffset
      ? Math.min(Math.max(0, minimumViewportOffset), maximumViewportOffset)
      : window.innerWidth / 2 - (centeredTextLeft + textWidth / 2);
    const offset = Math.min(
      Math.max(preferredOffset, minimumCardOffset),
      maximumCardOffset,
    );
    this.deleteHintText.style.setProperty(
      "--delete-hint-text-offset-x",
      `${Math.round(offset)}px`,
    );
  }

  private updateDeleteTarget(clientX: number, clientY: number): void {
    const bounds = this.deleteTargetBounds;
    if (!this.moved || !bounds || this.previewWidth <= 0) {
      this.deleteTarget.classList.remove("visible");
      this.setDeleteArmed(false);
      return;
    }
    this.deleteTarget.classList.add("visible");
    if (clientX - this.startX < DELETE_MIN_RIGHT_TRAVEL) {
      this.setDeleteArmed(false);
      return;
    }
    const previewLeft = clientX - 4;
    const previewRight = previewLeft + this.previewWidth;
    const overlapWidth = Math.max(
      0,
      Math.min(previewRight, bounds.right) - Math.max(previewLeft, bounds.left),
    );
    const overlap = overlapWidth / bounds.width;
    const verticalDistance = Math.abs(clientY - (bounds.top + bounds.height / 2));
    const wasArmed = this.deleteTarget.classList.contains("is-armed");
    const armed = wasArmed
      ? overlap >= DELETE_TARGET_EXIT_OVERLAP
        && verticalDistance <= DELETE_TARGET_EXIT_VERTICAL_DISTANCE
      : overlap >= DELETE_TARGET_ENTER_OVERLAP
        && verticalDistance <= DELETE_TARGET_ENTER_VERTICAL_DISTANCE;
    this.setDeleteArmed(armed);
    if (armed) this.updateDeleteHintPlacement(clientX, clientY);
  }
}

export function rowDragPlugin(onSelect?: () => void): Plugin {
  let draggedSource: DraggedSourceRange[] = [];
  let draggedDocument: ProseMirrorNode | null = null;
  return new Plugin({
    appendTransaction: (transactions, _oldState, state) => transactions.some((tr) => tr.docChanged && tr.getMeta("rowDrag"))
      ? closeHistory(state.tr) : null,
    props: {
      decorations: (state) => draggedSource.length === 0 || state.doc !== draggedDocument
        ? DecorationSet.empty
        : DecorationSet.create(state.doc, draggedSource.map(({ from, to }) => (
          Decoration.node(from, to, {
            class: "is-row-drag-source",
            style: "opacity: 0.5 !important",
          })
        ))),
    },
    view: (view) => new RowDragHandleView(view, (ranges) => {
      draggedSource = ranges;
      draggedDocument = view.state.doc;
      view.updateState(view.state);
    }, onSelect),
  });
}
