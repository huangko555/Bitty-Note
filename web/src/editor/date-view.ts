import { Plugin } from "prosemirror-state";
import { icon } from "../components/icons";
import { t } from "../i18n";
import { changesBlocks } from "./block-changes";
import { dateLabel, daysUntil, localDay, watchLocalDay } from "./calendar";
import { listItemCheckedAt } from "./commands/lists";

const symbols = {
  overdue: "circleAlert", today: "clock", soon: "calendarDot", later: "calendar", done: "calendar",
} as const;

function renderDate(element: HTMLTimeElement, today: string, done: boolean): void {
  const date = element.dateTime;
  const days = daysUntil(date, today);
  const state = done ? "done" : days < 0 ? "overdue" : days === 0 ? "today" : days <= 3 ? "soon" : "later";
  const detail = done ? t("dateCompleted") : days === 0 ? t("dateDueToday")
    : days < 0 ? t(days === -1 ? "dateOneDayOverdue" : "dateOverdue", { count: -days })
    : t(days === 1 ? "dateOneDayLeft" : "dateUpcoming", { count: days });
  const label = state === "today" ? t("dateToday") : dateLabel(date, today);
  element.dataset.dateState = state;
  element.title = `${dateLabel(date, today, true)} · ${detail}`;
  element.setAttribute("aria-label", `${t("changeDate")}, ${element.title}`);
  element.innerHTML = icon(symbols[state]);
  element.append(label);
}

// Keep the clock in the view. A change of day or language must never create
// a document transaction, update the note's revision or disturb undo history.
export function createDateViews() {
  const dates = new Set<(force: boolean) => void>();
  let day = localDay();
  let stopClock: (() => void) | undefined;
  function refresh(force = true) {
    for (const update of dates) update(force);
  }
  const plugin: Plugin<number> = new Plugin({
    // Reused dates can change owners on a block edit. Typing inside a row
    // cannot, and resolving every date position walks the list repeatedly.
    state: {
      init: () => 0,
      apply: (tr, revision) => changesBlocks(tr) ? revision + 1 : revision,
    },
    props: {
      nodeViews: {
        date(node, view, getPos) {
          const dom = document.createElement("time");
          dom.dateTime = node.attrs.date;
          dom.className = "date-chip";
          dom.dataset.noteDate = "";
          dom.dataset.editorControl = "true";
          dom.setAttribute("role", "button");
          dom.setAttribute("aria-haspopup", "dialog");
          dom.tabIndex = 0;
          const update = (force: boolean) => {
            const pos = getPos();
            if (pos === undefined) return;
            const done = listItemCheckedAt(view.state.doc.resolve(pos)) === true;
            if (force || (dom.dataset.dateState === "done") !== done) renderDate(dom, day, done);
          };
          // Focus and decorations can recreate a view without changing the doc.
          // Paint before attaching it, including the correct parent task state.
          if (!dates.size) {
            day = localDay();
            stopClock = watchLocalDay(today => {
              day = today;
              refresh();
            });
          }
          update(true);
          dates.add(update);
          return {
            dom,
            destroy() {
              dates.delete(update);
              if (!dates.size) stopClock?.();
            },
          };
        },
      },
    },
    view() {
      return {
        update(view, previous) {
          if (dates.size && plugin.getState(view.state) !== plugin.getState(previous)) refresh(false);
        },
      };
    },
  });
  return { plugin, refresh };
}
