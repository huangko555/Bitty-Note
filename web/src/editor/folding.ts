import createLucideElement from "lucide/dist/esm/createElement.mjs";
import ChevronUp from "lucide/dist/esm/icons/chevron-up.mjs";
import { type Node as ProseMirrorNode } from "prosemirror-model";
import { Plugin, PluginKey, TextSelection } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";

import { t } from "../i18n";
import { changesBlocks } from "./block-changes";
import { preserveVisualAnchorDuring } from "./editor-viewport";
import { preserveViewportInHistory } from "./history-viewport";
import { noteSchema } from "./schema";

const foldingKey = new PluginKey<DecorationSet>("folding");

export const FOLD_HOVER_EVENT = "bitty-fold-hover";

export interface FoldHoverDetail {
  position: number;
  visible: boolean;
}

function headingSectionEnd(doc: ProseMirrorNode, headingIndex: number): number {
  let index = headingIndex + 1;
  while (index < doc.childCount && doc.child(index).type !== noteSchema.nodes.heading) {
    index += 1;
  }
  return index;
}

export function foldable(node: ProseMirrorNode, doc: ProseMirrorNode, index = -1): boolean {
  if (node.type === noteSchema.nodes.list_item) return node.childCount > 1;
  return node.type === noteSchema.nodes.heading
    && index >= 0
    && headingSectionEnd(doc, index) > index + 1;
}

function contentRowCount(node: ProseMirrorNode): number {
  let listItems = 0;
  node.descendants((descendant) => {
    if (descendant.type === noteSchema.nodes.list_item) listItems += 1;
  });
  return listItems || 1;
}

function hiddenRowCount(owner: ProseMirrorNode, doc: ProseMirrorNode, index = -1): number {
  if (owner.type === noteSchema.nodes.heading) {
    let count = 0;
    for (let childIndex = index + 1; childIndex < headingSectionEnd(doc, index); childIndex += 1) {
      count += contentRowCount(doc.child(childIndex));
    }
    return count;
  }

  let count = 0;
  for (let childIndex = 1; childIndex < owner.childCount; childIndex += 1) {
    count += contentRowCount(owner.child(childIndex));
  }
  return count;
}

function foldButton(
  ownerPosition: number,
  owner: ProseMirrorNode,
  hiddenCount: number,
): (view: EditorView) => HTMLElement {
  return (view) => {
    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    button.className = `fold-toggle${owner.attrs.collapsed ? " is-collapsed" : ""}`;
    button.dataset.editorControl = "true";
    button.setAttribute("contenteditable", "false");
    const label = owner.attrs.collapsed
      ? t("expandContentCount", { count: hiddenCount })
      : t("collapseContent");
    button.setAttribute("aria-label", label);
    button.title = label;
    if (owner.attrs.collapsed) {
      const count = document.createElement("span");
      count.className = "fold-toggle-count";
      count.textContent = hiddenCount > 9 ? "9+" : String(hiddenCount);
      button.append(count);
    } else {
      button.append(createLucideElement(ChevronUp, {
        class: "lucide-icon",
        "aria-hidden": "true",
      }));
    }
    const setHoverVisible = (visible: boolean): void => {
      view.dom.dispatchEvent(new CustomEvent<FoldHoverDetail>(FOLD_HOVER_EVENT, {
        detail: { position: ownerPosition, visible },
      }));
    };
    button.addEventListener("pointerenter", () => setHoverVisible(true));
    button.addEventListener("pointerleave", () => setHoverVisible(false));
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      setHoverVisible(false);
      const node = view.state.doc.nodeAt(ownerPosition);
      if (!node || node.type !== owner.type) return;
      const collapsing = !node.attrs.collapsed;
      const transaction = preserveViewportInHistory(
        view.state.tr.setNodeMarkup(ownerPosition, undefined, {
          ...node.attrs,
          collapsed: collapsing,
        }),
      );
      if (collapsing) {
        const caret = node.type === noteSchema.nodes.heading
          ? ownerPosition + node.nodeSize - 1
          : ownerPosition + node.firstChild!.nodeSize;
        let hiddenFrom = caret;
        let hiddenTo = ownerPosition + node.nodeSize;
        if (node.type === noteSchema.nodes.heading) {
          let position = 0;
          for (let index = 0; index < view.state.doc.childCount; index += 1) {
            const child = view.state.doc.child(index);
            if (position === ownerPosition) {
              hiddenFrom = ownerPosition + node.nodeSize;
              hiddenTo = hiddenFrom;
              const end = headingSectionEnd(view.state.doc, index);
              for (let childIndex = index + 1; childIndex < end; childIndex += 1) {
                hiddenTo += view.state.doc.child(childIndex).nodeSize;
              }
              break;
            }
            position += child.nodeSize;
          }
        }
        if (
          view.state.selection.from < hiddenTo
          && view.state.selection.to > hiddenFrom
        ) {
          transaction.setSelection(TextSelection.create(transaction.doc, caret));
        }
      }
      const host = view.dom.parentElement;
      const locateOwnerTop = (): number | null => {
        const ownerDom = view.nodeDOM(ownerPosition);
        return ownerDom instanceof HTMLElement ? ownerDom.getBoundingClientRect().top : null;
      };
      if (host) {
        preserveVisualAnchorDuring(host, locateOwnerTop, () => view.dispatch(transaction));
      } else {
        view.dispatch(transaction);
      }
    });
    return button;
  };
}

function foldingDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  // Keep the absolutely positioned toggle before the text. At the end it
  // separates a trailing date from ProseMirror's caret buffer in Chromium.
  const toggleSpec = { side: -1, marks: [] };
  let topLevelPosition = 0;
  for (let index = 0; index < doc.childCount; index += 1) {
    const node = doc.child(index);
    if (node.type === noteSchema.nodes.heading && foldable(node, doc, index)) {
      decorations.push(Decoration.node(
        topLevelPosition,
        topLevelPosition + node.nodeSize,
        { class: "has-fold-toggle" },
      ));
      decorations.push(Decoration.widget(
        topLevelPosition + 1,
        foldButton(topLevelPosition, node, hiddenRowCount(node, doc, index)),
        toggleSpec,
      ));
      if (node.attrs.collapsed) {
        let hiddenPosition = topLevelPosition + node.nodeSize;
        const end = headingSectionEnd(doc, index);
        for (let hiddenIndex = index + 1; hiddenIndex < end; hiddenIndex += 1) {
          const hidden = doc.child(hiddenIndex);
          decorations.push(Decoration.node(
            hiddenPosition,
            hiddenPosition + hidden.nodeSize,
            { class: "is-folded-content" },
          ));
          hiddenPosition += hidden.nodeSize;
        }
      }
    }
    topLevelPosition += node.nodeSize;
  }

  doc.descendants((node, position) => {
    if (node.type !== noteSchema.nodes.list_item || !foldable(node, doc)) return true;
    decorations.push(Decoration.node(
      position,
      position + node.nodeSize,
      {
        class: `has-fold-toggle${node.attrs.collapsed ? " is-collapsed-list-item" : ""}`,
      },
    ));
    decorations.push(Decoration.widget(
      position + 2,
      foldButton(position, node, hiddenRowCount(node, doc)),
      toggleSpec,
    ));
    return true;
  });
  return DecorationSet.create(doc, decorations);
}

export function foldingPlugin(): Plugin {
  return new Plugin<DecorationSet>({
    key: foldingKey,
    state: {
      init: (_config, state) => foldingDecorations(state.doc),
      apply: (transaction, current) => {
        if (!transaction.docChanged || (current === DecorationSet.empty && !changesBlocks(transaction))) return current;
        return foldingDecorations(transaction.doc);
      },
    },
    props: {
      decorations(state) {
        const folds = foldingKey.getState(state);
        const { doc, selection } = state;
        if (!folds || folds === DecorationSet.empty || selection.empty) return folds;
        const selected: Decoration[] = [];
        doc.nodesBetween(selection.from, selection.to, (node, pos) => {
          if (!node.attrs.collapsed) return;
          const hiddenFrom = node.type === noteSchema.nodes.heading
            ? pos + node.nodeSize
            : pos + 1 + node.firstChild!.nodeSize;
          if (selection.from < hiddenFrom && selection.to > hiddenFrom) {
            selected.push(Decoration.node(pos, pos + node.nodeSize, { class: "fold-selected" }));
          }
        });
        return folds.add(doc, selected);
      },
    },
    appendTransaction: (transactions, _oldState, newState) => {
      if (!transactions.some(changesBlocks)) return null;
      const transaction = newState.tr;
      newState.doc.descendants((node, position) => {
        if (
          node.type === noteSchema.nodes.list_item
          && node.attrs.collapsed
          && node.childCount <= 1
        ) {
          transaction.setNodeMarkup(position, undefined, { ...node.attrs, collapsed: false });
        }
        return true;
      });
      let position = 0;
      for (let index = 0; index < newState.doc.childCount; index += 1) {
        const node = newState.doc.child(index);
        if (
          node.type === noteSchema.nodes.heading
          && node.attrs.collapsed
          && headingSectionEnd(newState.doc, index) === index + 1
        ) {
          transaction.setNodeMarkup(position, undefined, { ...node.attrs, collapsed: false });
        }
        position += node.nodeSize;
      }
      return transaction.steps.length ? transaction : null;
    },
  });
}
