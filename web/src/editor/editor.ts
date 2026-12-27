import { baseKeymap, chainCommands, setBlockType, toggleMark } from "prosemirror-commands";
import {
  closeHistory,
  history,
  isHistoryTransaction,
  redoNoScroll,
  undoNoScroll,
} from "prosemirror-history";
import { foldCurrentRow, moveCurrentRow, toggleCurrentTask } from "./commands/rows";
import { deleteDate, inputRulePlugin } from "./commands/input";
import {
  exitEmptyListItem, joinEmptyParagraphAfterList, joinParagraphAfterList,
  liftListItemAtStart, listKind, nearestList, sinkListItemAcrossTypes, splitCurrentListItem, toggleList,
} from "./commands/lists";
export {
  exitEmptyListItem, joinEmptyParagraphAfterList, joinParagraphAfterList,
  liftListItemAtStart, sinkListItemAcrossTypes, toggleList,
} from "./commands/lists";
import { keymap } from "prosemirror-keymap";
import { type Node as ProseMirrorNode, Slice } from "prosemirror-model";
import {
  liftListItem,
  sinkListItem,
} from "prosemirror-schema-list";
import { AllSelection, EditorState, Selection, TextSelection, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";

import { recoverClickedTextblockSelection } from "./click-selection";
import { createDateViews } from "./date-view";
import { isDate } from "./calendar";
import { listNormalizationPlugin } from "./list-normalization";
import { foldingPlugin } from "./folding";
import { parseMarkdown, parseSupportedFragment, serializeClipboardMarkdown, serializeMarkdown } from "./markdown";
import { rowDragPlugin } from "./row-drag";
import { rowInsertPlugin } from "./row-insert";
import { noteSchema } from "./schema";
import { preserveViewportDuring } from "./editor-viewport";
import {
  appliedHistoryViewportIntent,
  historyViewportIntentPlugin,
  preserveViewportInHistory,
  transactionPreservesViewport,
} from "./history-viewport";
import { keepRectVisible } from "./selection-visibility";
import { documentTailAt } from "./editor-tail";
import {
  DEFAULT_HIGHLIGHT_COLOR,
  type HighlightColor,
  isHighlightColor,
} from "./highlight";

export type EditorAction =
  | "heading"
  | "strong"
  | "em"
  | "strike"
  | "highlight"
  | "bullet"
  | "ordered"
  | "task";

export type ListKind = "bullet" | "ordered" | "task";

export interface EditorSnapshot {
  markdown: string;
  mode: "wysiwyg" | "raw";
  rawReason?: string;
}

export interface EditorController {
  readonly mode: "wysiwyg" | "raw";
  getMarkdown(): string;
  run(action: EditorAction): void;
  activeActions(): Set<EditorAction>;
  applyHighlight(color: HighlightColor): void;
  toggleHighlight(color: HighlightColor): void;
  highlightState(): HighlightColor | "mixed" | null;
  setDate(value: string | null, target?: HTMLTimeElement): void;
  refreshDates?(): void;
  undo(): boolean;
  redo(): boolean;
  focus(): void;
  clearSelection(): void;
  handleDocumentTailPress(event: MouseEvent): boolean;
  ensureSelectionVisible(bottomInset?: number): void;
  destroy(): void;
}

export function handleWindowEditorHistoryShortcut(
  event: KeyboardEvent,
  target: Pick<EditorController, "undo" | "redo"> | null,
): boolean {
  if (!target || event.defaultPrevented || event.isComposing || event.altKey) return false;
  if (!event.ctrlKey && !event.metaKey) return false;
  const eventTarget = event.target;
  if (
    eventTarget instanceof HTMLInputElement
    || eventTarget instanceof HTMLTextAreaElement
    || (eventTarget instanceof HTMLElement && eventTarget.isContentEditable)
  ) {
    return false;
  }

  const key = event.key.toLowerCase();
  const action = key === "z" && !event.shiftKey
    ? "undo"
    : (key === "y" && !event.shiftKey) || (key === "z" && event.shiftKey)
      ? "redo"
      : null;
  if (!action || !target[action]()) return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

interface EditorCallbacks {
  onChange: (markdown: string) => void;
  onDocumentChange?: (serialize: () => string) => void;
  onFocusChange: (focused: boolean) => void;
  onSelectionChange: (reveal: boolean) => void;
  onShowToolbar?: () => void;
}

function literalTextSlice(text: string): Slice {
  const blocks = text.replace(/\r\n?/g, "\n").split("\n").map((line) =>
    noteSchema.nodes.paragraph.create(null, line ? noteSchema.text(line) : undefined),
  );
  return Slice.maxOpen(noteSchema.nodes.doc.create(null, blocks).content);
}

function restoreNativeSelection(view: EditorView, anchor: number, head: number): void {
  window.queueMicrotask(() => {
    if (!view.dom.isConnected) return;
    const selection = view.dom.ownerDocument.getSelection();
    if (!selection) return;
    try {
      const anchorPoint = view.domAtPos(anchor);
      const headPoint = view.domAtPos(head);
      selection.setBaseAndExtent(
        anchorPoint.node,
        anchorPoint.offset,
        headPoint.node,
        headPoint.offset,
      );
    } catch {
      // The document may have changed again before the queued restoration.
    }
  });
}

class RichEditor implements EditorController {
  readonly mode = "wysiwyg" as const;
  private readonly view: EditorView;
  private readonly dateViews = createDateViews();

  constructor(private readonly host: HTMLElement, doc: ProseMirrorNode, private readonly callbacks: EditorCallbacks) {
    let composingAcrossRows: { original: EditorState; range: TextSelection } | null = null;
    this.view = new EditorView(host, {
      attributes: { spellcheck: "false" },
      scrollMargin: { top: 8, right: 0, bottom: 8, left: 0 },
      state: EditorState.create({
        schema: noteSchema,
        doc,
        plugins: [
          inputRulePlugin(),
          this.dateViews.plugin,
          listNormalizationPlugin(),
          foldingPlugin(),
          history(),
          historyViewportIntentPlugin(),
          rowDragPlugin(callbacks.onShowToolbar),
          rowInsertPlugin(callbacks.onShowToolbar),
          keymap({
            "Mod-z": undoNoScroll,
            "Mod-y": redoNoScroll,
            "Mod-Shift-z": redoNoScroll,
            "Mod-Enter": toggleCurrentTask,
            "Alt-ArrowUp": moveCurrentRow(-1),
            "Alt-ArrowDown": moveCurrentRow(1),
            "Alt-ArrowLeft": foldCurrentRow(true),
            "Alt-ArrowRight": foldCurrentRow(false),
            Enter: splitCurrentListItem,
            Delete: deleteDate(1),
            Backspace: chainCommands(
              deleteDate(-1),
              exitEmptyListItem,
              liftListItemAtStart,
              joinEmptyParagraphAfterList,
              joinParagraphAfterList,
            ),
            Tab: chainCommands(
              sinkListItemAcrossTypes,
              sinkListItem(noteSchema.nodes.list_item),
            ),
            "Shift-Tab": liftListItem(noteSchema.nodes.list_item),
          }),
          keymap(baseKeymap),
        ],
      }),
      dispatchTransaction: (transaction) => {
        const next = this.view.state.apply(transaction);
        this.view.updateState(next);
        // Preedit text is temporary. Never let it reach autosave or replace an
        // unrelated edit made while the input method was active.
        if (composingAcrossRows && transaction.getMeta("composition") !== undefined) return;
        if (transaction.docChanged) {
          composingAcrossRows = null;
          const doc = next.doc;
          if (this.callbacks.onDocumentChange) this.callbacks.onDocumentChange(() => serializeMarkdown(doc));
          else this.callbacks.onChange(serializeMarkdown(doc));
        }
        if (transaction.selectionSet || transaction.docChanged) {
          const historyIntent = isHistoryTransaction(transaction)
            ? appliedHistoryViewportIntent(next)
            : null;
          this.callbacks.onSelectionChange(
            historyIntent
              ? historyIntent === "reveal"
              : transaction.scrolledIntoView && !transactionPreservesViewport(transaction),
          );
        }
      },
      handleDOMEvents: {
        compositionstart: (view) => {
          // Chromium can restart composition without an intervening end event
          // when a select-all range starts before a task checkbox.
          const original = composingAcrossRows?.original ?? view.state;
          const { selection, tr } = original;
          const range = selection instanceof AllSelection
            ? TextSelection.between(selection.$from, selection.$to)
            : selection;
          if (!(range instanceof TextSelection) || range.$from.sameParent(range.$to)) return false;
          // Let the IME compose in one stable text block. Deleting the selected
          // rows up front can remove the first list item or restart composition.
          composingAcrossRows = { original, range };
          tr.setSelection(TextSelection.create(tr.doc, range.from, range.$from.end()));
          view.updateState(original.apply(tr));
          return false;
        },
        compositionend: (view, event) => {
          if (!composingAcrossRows) return false;
          const { original, range } = composingAcrossRows;
          composingAcrossRows = null;
          // Discard the temporary composition history. Esc restores the original
          // selection, and a commit replaces the full range in one undo step.
          view.updateState(original);
          if (event.data) {
            const tr = closeHistory(original.tr).setSelection(range);
            view.dispatch(tr.insertText(event.data).scrollIntoView());
          }
          return false;
        },
        click: (view, event) => {
          recoverClickedTextblockSelection(view, event.target);
          return false;
        },
        mousedown: (_view, event) => {
          const target = event.target;
          if (
            target instanceof HTMLInputElement
            && target.dataset.taskCheckbox === "true"
          ) {
            event.preventDefault();
            return true;
          }
          return false;
        },
        change: (view, event) => {
          const target = event.target;
          if (
            !(target instanceof HTMLInputElement)
            || target.dataset.taskCheckbox !== "true"
          ) {
            return false;
          }
          const item = target.closest("li.task-list-item");
          if (!item) return false;
          const position = view.posAtDOM(item, 0) - 1;
          const node = view.state.doc.nodeAt(position);
          if (node?.type !== noteSchema.nodes.list_item || typeof node.attrs.checked !== "boolean") return false;
          const checked = node.attrs.checked;
          // ProseMirror may reuse this input for another row during the update.
          target.checked = checked;
          const hadFocus = view.hasFocus();
          view.dispatch(preserveViewportInHistory(
            view.state.tr.setNodeMarkup(position, undefined, {
              ...node.attrs,
              checked: !checked,
            }),
          ));
          if (hadFocus) {
            restoreNativeSelection(
              view,
              view.state.selection.anchor,
              view.state.selection.head,
            );
          }
          return true;
        },
        focus: () => {
          this.callbacks.onFocusChange(true);
          return false;
        },
        blur: () => {
          this.callbacks.onFocusChange(false);
          return false;
        },
      },
      handlePaste: (view, event) => {
        const text = event.clipboardData?.getData("text/plain");
        if (text === undefined) return false;
        const fragment = parseSupportedFragment(text);
        const slice = fragment ? Slice.maxOpen(fragment.content) : literalTextSlice(text);
        view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
        return true;
      },
      clipboardTextSerializer: (slice) => {
        try {
          // Open ancestors can contain only the selected sublist, with no parent
          // text. Keep its own list markers without emitting empty parent items.
          let content = slice.content;
          let markdownContent = content;
          for (let depth = Math.min(slice.openStart, slice.openEnd); depth > 0 && content.childCount === 1; depth--) {
            content = content.firstChild!.content;
            const type = content.firstChild?.type;
            if (type === noteSchema.nodes.bullet_list || type === noteSchema.nodes.ordered_list) {
              markdownContent = content;
            }
          }
          if (content.childCount === 1 && content.firstChild?.type === noteSchema.nodes.date) {
            const paragraph = noteSchema.nodes.paragraph.create(null, content);
            return serializeMarkdown(noteSchema.nodes.doc.create(null, paragraph)).replace(/\n$/, "");
          }
          return serializeClipboardMarkdown(noteSchema.nodes.doc.create(null, markdownContent));
        } catch {
          return slice.content.textBetween(0, slice.content.size, "\n");
        }
      },
    });
  }

  getMarkdown(): string {
    return serializeMarkdown(this.view.state.doc);
  }

  refreshDates(): void {
    this.dateViews.refresh();
  }

  setDate(value: string | null, target?: HTMLTimeElement): void {
    if (value !== null && !isDate(value)) return;
    const { state } = this.view;
    const transaction = closeHistory(state.tr);
    if (target) {
      if (!this.view.dom.contains(target) || value === target.dateTime) return;
      const from = this.view.posAtDOM(target, 0, -1);
      const node = state.doc.nodeAt(from);
      if (node?.type !== noteSchema.nodes.date || node.attrs.date !== target.dateTime) return;
      if (value === null) transaction.delete(from, from + node.nodeSize);
      else transaction.setNodeMarkup(from, undefined, { date: value });
    } else {
      if (!value) return;
      transaction.replaceSelectionWith(noteSchema.nodes.date.create({ date: value }));
    }
    preserveViewportDuring(this.host, () => this.dispatchPreservingViewport(transaction));
  }

  run(action: EditorAction): void {
    if (action === "highlight") {
      this.toggleHighlight(DEFAULT_HIGHLIGHT_COLOR);
      return;
    }
    preserveViewportDuring(this.host, () => {
      if (
        action === "strong"
        || action === "em"
        || action === "strike"
      ) {
        toggleMark(noteSchema.marks[action])(
          this.view.state,
          this.dispatchPreservingViewport,
        );
      } else if (action === "heading") {
        this.toggleHeading();
      } else {
        this.setList(action);
      }
      this.view.focus();
    });
    this.callbacks.onSelectionChange(false);
  }

  applyHighlight(color: HighlightColor): void {
    this.updateHighlight(color, false);
  }

  toggleHighlight(color: HighlightColor): void {
    this.updateHighlight(color, true);
  }

  highlightState(): HighlightColor | "mixed" | null {
    const state = this.view.state;
    const markType = noteSchema.marks.highlight;
    if (state.selection.empty) {
      const mark = markType.isInSet(state.storedMarks ?? state.selection.$from.marks());
      return mark && isHighlightColor(mark.attrs.color)
        ? mark.attrs.color
        : null;
    }

    let selectedColor: HighlightColor | null | undefined;
    let mixed = false;
    let sawText = false;
    state.doc.nodesBetween(state.selection.from, state.selection.to, (node, position) => {
      if (!node.isText) return;
      const from = Math.max(state.selection.from, position);
      const to = Math.min(state.selection.to, position + node.nodeSize);
      if (from >= to) return;
      sawText = true;
      const mark = markType.isInSet(node.marks);
      const color = mark && isHighlightColor(mark.attrs.color) ? mark.attrs.color : null;
      if (selectedColor === undefined) selectedColor = color;
      else if (selectedColor !== color) mixed = true;
    });
    if (!sawText) return null;
    return mixed ? "mixed" : selectedColor ?? null;
  }

  private updateHighlight(color: HighlightColor, toggle: boolean): void {
    preserveViewportDuring(this.host, () => {
      const state = this.view.state;
      const markType = noteSchema.marks.highlight;
      const current = this.highlightState();
      const remove = toggle && current !== null && current !== "mixed";
      let transaction = state.tr;
      if (state.selection.empty) {
        transaction = transaction.removeStoredMark(markType);
        if (!remove) transaction = transaction.addStoredMark(markType.create({ color }));
      } else {
        transaction = transaction.removeMark(state.selection.from, state.selection.to, markType);
        if (!remove) {
          transaction = transaction.addMark(
            state.selection.from,
            state.selection.to,
            markType.create({ color }),
          );
        }
      }
      this.dispatchPreservingViewport(transaction);
      this.view.focus();
    });
    this.callbacks.onSelectionChange(false);
  }

  activeActions(): Set<EditorAction> {
    const active = new Set<EditorAction>();
    const state = this.view.state;
    for (const markName of ["strong", "em", "strike", "highlight"] as const) {
      const mark = noteSchema.marks[markName];
      if (state.selection.empty ? mark.isInSet(state.storedMarks ?? state.selection.$from.marks()) : state.doc.rangeHasMark(state.selection.from, state.selection.to, mark)) {
        active.add(markName);
      }
    }
    if (state.selection.$from.parent.type === noteSchema.nodes.heading) active.add("heading");
    const kind = listKind(state);
    if (kind) active.add(kind);
    return active;
  }

  undo(): boolean {
    return undoNoScroll(this.view.state, this.view.dispatch);
  }

  redo(): boolean {
    return redoNoScroll(this.view.state, this.view.dispatch);
  }

  focus(): void {
    this.view.focus();
  }

  clearSelection(): void {
    const selection = this.view.state.selection;
    if (!selection.empty) {
      this.view.dispatch(this.view.state.tr.setSelection(
        TextSelection.create(this.view.state.doc, selection.head),
      ));
    }
    this.view.dom.ownerDocument.getSelection()?.removeAllRanges();
  }

  handleDocumentTailPress(event: MouseEvent): boolean {
    const tail = documentTailAt(
      this.view,
      this.host,
      event.clientX,
      event.clientY,
    );
    if (!tail) return false;
    const zoneRect = tail.element.getBoundingClientRect();
    if (tail.kind !== "blank" && event.clientY <= zoneRect.bottom) return false;

    event.preventDefault();
    const selection = tail.kind === "blank" && tail.terminalBlankSelectionPosition !== null
      ? TextSelection.create(this.view.state.doc, tail.terminalBlankSelectionPosition)
      : Selection.near(
        this.view.state.doc.resolve(this.view.state.doc.content.size),
        -1,
      );
    this.view.dispatch(this.view.state.tr.setSelection(selection).scrollIntoView());
    this.view.focus();
    return true;
  }

  ensureSelectionVisible(bottomInset = 0): void {
    keepRectVisible(
      this.host,
      this.view.coordsAtPos(this.view.state.selection.head),
      bottomInset,
    );
  }

  destroy(): void {
    this.view.destroy();
  }

  private toggleHeading(): void {
    const state = this.view.state;
    if (state.selection.$from.parent.type === noteSchema.nodes.heading) {
      setBlockType(noteSchema.nodes.paragraph)(state, this.dispatchPreservingViewport);
      return;
    }
    while (nearestList(this.view.state)) {
      if (!liftListItem(noteSchema.nodes.list_item)(
        this.view.state,
        this.dispatchPreservingViewport,
      )) break;
    }
    setBlockType(noteSchema.nodes.heading, { level: 1 })(
      this.view.state,
      this.dispatchPreservingViewport,
    );
  }

  private setList(kind: ListKind): void {
    toggleList(this.view.state, this.dispatchPreservingViewport, kind);
  }

  private readonly dispatchPreservingViewport = (transaction: Transaction): void => {
    this.view.dispatch(preserveViewportInHistory(transaction));
  };
}

class RawEditor implements EditorController {
  readonly mode = "raw" as const;
  private readonly textarea: HTMLTextAreaElement;

  constructor(host: HTMLElement, content: string, callbacks: EditorCallbacks) {
    this.textarea = document.createElement("textarea");
    this.textarea.className = "raw-editor";
    this.textarea.value = content;
    this.textarea.setAttribute("spellcheck", "false");
    this.textarea.addEventListener("input", () => callbacks.onChange(this.textarea.value));
    this.textarea.addEventListener("focus", () => callbacks.onFocusChange(true));
    this.textarea.addEventListener("blur", () => callbacks.onFocusChange(false));
    host.append(this.textarea);
  }

  getMarkdown(): string {
    return this.textarea.value;
  }

  run(_action: EditorAction): void {}

  setDate(): void {}

  activeActions(): Set<EditorAction> {
    return new Set();
  }

  applyHighlight(_color: HighlightColor): void {}

  toggleHighlight(_color: HighlightColor): void {}

  highlightState(): HighlightColor | "mixed" | null {
    return null;
  }

  undo(): boolean {
    return false;
  }

  redo(): boolean {
    return false;
  }

  focus(): void {
    this.textarea.focus();
  }

  clearSelection(): void {
    if (this.textarea.selectionStart !== this.textarea.selectionEnd) {
      const position = this.textarea.selectionEnd;
      this.textarea.setSelectionRange(position, position);
    }
    this.textarea.ownerDocument.getSelection()?.removeAllRanges();
  }

  handleDocumentTailPress(_event: MouseEvent): boolean {
    return false;
  }

  ensureSelectionVisible(_bottomInset = 0): void {}

  destroy(): void {
    this.textarea.remove();
  }
}

export function createEditor(
  host: HTMLElement,
  markdown: string,
  callbacks: EditorCallbacks,
): { controller: EditorController; snapshot: EditorSnapshot } {
  const parsed = parseMarkdown(markdown);
  if (parsed.mode === "raw") {
    return {
      controller: new RawEditor(host, parsed.markdown, callbacks),
      snapshot: { mode: "raw", markdown: parsed.markdown, rawReason: parsed.reason },
    };
  }
  return {
    controller: new RichEditor(host, parsed.doc, callbacks),
    snapshot: { mode: "wysiwyg", markdown: parsed.markdown },
  };
}
