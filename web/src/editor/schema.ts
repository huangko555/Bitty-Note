import { Schema, type DOMOutputSpec, type NodeSpec } from "prosemirror-model";

import { DEFAULT_HIGHLIGHT_COLOR, isHighlightColor } from "./highlight";
import { isDate } from "./calendar";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

function taskCheckIcon(): SVGElement {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("class", "task-check-icon");
  svg.setAttribute("viewBox", "0 0 17 17");
  svg.setAttribute("aria-hidden", "true");

  const box = document.createElementNS(SVG_NAMESPACE, "rect");
  box.setAttribute("class", "task-check-box");
  box.setAttribute("x", ".5");
  box.setAttribute("y", ".5");
  box.setAttribute("width", "16");
  box.setAttribute("height", "16");
  box.setAttribute("rx", "6");

  const mark = document.createElementNS(SVG_NAMESPACE, "path");
  mark.setAttribute("class", "task-check-mark");
  mark.setAttribute("d", "M4 8.9 6.8 11.7 12.3 6.3");
  svg.append(box, mark);
  return svg;
}

const listItem: NodeSpec = {
  attrs: { checked: { default: null }, collapsed: { default: false } },
  content: "paragraph block*",
  defining: true,
  parseDOM: [
    {
      tag: "li.task-list-item",
      getAttrs: (dom) => ({
        checked: (dom as HTMLElement).querySelector<HTMLInputElement>("input[type=checkbox]")?.defaultChecked ?? false,
        collapsed: (dom as HTMLElement).dataset.collapsed === "true",
      }),
    },
    {
      tag: "li",
      getAttrs: (dom) => ({
        checked: null,
        collapsed: (dom as HTMLElement).dataset.collapsed === "true",
      }),
    },
  ],
  toDOM(node): DOMOutputSpec {
    const collapsed = node.attrs.collapsed ? "true" : undefined;
    if (typeof node.attrs.checked !== "boolean") {
      return ["li", { "data-collapsed": collapsed }, 0];
    }
    return [
      "li",
      {
        class: `task-list-item${node.attrs.checked ? " is-checked" : ""}`,
        "data-checked": String(node.attrs.checked),
        "data-collapsed": collapsed,
      },
      [
        "span",
        { class: "task-check", contenteditable: "false" },
        [
          "input",
          {
            type: "checkbox",
            checked: node.attrs.checked ? "checked" : undefined,
            "data-task-checkbox": "true",
            "data-editor-control": "true",
            tabindex: "-1",
          },
        ],
        taskCheckIcon(),
      ],
      ["div", { class: "task-content" }, 0],
    ];
  },
};

export const noteSchema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: {
      content: "inline*",
      group: "block",
      parseDOM: [{ tag: "p" }],
      toDOM: () => ["p", 0],
    },
    heading: {
      attrs: { level: { default: 1 }, collapsed: { default: false } },
      content: "inline*",
      group: "block",
      defining: true,
      parseDOM: [{
        tag: "h1",
        getAttrs: (dom) => ({
          level: 1,
          collapsed: (dom as HTMLElement).dataset.collapsed === "true",
        }),
      }],
      toDOM: (node) => [
        "h1",
        { "data-collapsed": node.attrs.collapsed ? "true" : undefined },
        0,
      ],
    },
    ordered_list: {
      attrs: { order: { default: 1 } },
      content: "list_item+",
      group: "block",
      parseDOM: [
        {
          tag: "ol",
          getAttrs: (dom) => ({
            order: Number((dom as HTMLElement).getAttribute("start") ?? 1),
          }),
        },
      ],
      toDOM: (node) => [
        "ol",
        {
          start: node.attrs.order === 1 ? undefined : node.attrs.order,
          style: `--list-start: ${node.attrs.order - 1}`,
        },
        0,
      ],
    },
    bullet_list: {
      content: "list_item+",
      group: "block",
      parseDOM: [{ tag: "ul" }],
      toDOM: () => ["ul", 0],
    },
    list_item: listItem,
    date: {
      attrs: { date: {} },
      inline: true,
      group: "inline",
      atom: true,
      draggable: true,
      leafText: (node) => `@${node.attrs.date}`,
      parseDOM: [{
        tag: "time[data-note-date]",
        getAttrs: (dom) => {
          const date = dom.getAttribute("datetime");
          return isDate(date) ? { date } : false;
        },
      }],
      toDOM: (node) => [
        "time", { "data-note-date": "", datetime: node.attrs.date }, `@${node.attrs.date}`,
      ],
    },
    html_comment_block: {
      attrs: { source: { default: "" } },
      group: "block",
      atom: true,
      selectable: false,
      parseDOM: [{
        tag: "div[data-html-comment]",
        getAttrs: (dom) => ({ source: (dom as HTMLElement).getAttribute("data-html-comment") }),
      }],
      toDOM: (node) => ["div", { "data-html-comment": node.attrs.source, hidden: "" }],
    },
    html_comment: {
      attrs: { source: { default: "" } },
      inline: true,
      group: "inline",
      atom: true,
      selectable: false,
      parseDOM: [{
        tag: "span[data-html-comment]",
        getAttrs: (dom) => ({ source: (dom as HTMLElement).getAttribute("data-html-comment") }),
      }],
      toDOM: (node) => ["span", { "data-html-comment": node.attrs.source, hidden: "" }],
    },
    hard_break: {
      inline: true,
      group: "inline",
      selectable: false,
      parseDOM: [{ tag: "br" }],
      toDOM: () => ["br"],
    },
    text: { group: "inline" },
  },
  marks: {
    em: {
      parseDOM: [{ tag: "em" }, { tag: "i" }],
      toDOM: () => ["em", 0],
    },
    strong: {
      parseDOM: [{ tag: "strong" }, { tag: "b" }],
      toDOM: () => ["strong", 0],
    },
    strike: {
      parseDOM: [{ tag: "s" }, { tag: "del" }, { tag: "strike" }],
      toDOM: () => ["s", 0],
    },
    highlight: {
      attrs: { color: { default: DEFAULT_HIGHLIGHT_COLOR } },
      parseDOM: ["mark", "span.text-highlight"].map((tag) => ({
        tag,
        getAttrs: (element: HTMLElement) => ({
          color: isHighlightColor(element.dataset.highlightColor)
            ? element.dataset.highlightColor
            : DEFAULT_HIGHLIGHT_COLOR,
        }),
      })),
      toDOM: (mark) => [
        "mark",
        {
          class: "text-highlight",
          "data-highlight-color": mark.attrs.color,
        },
        0,
      ],
    },
  },
});
