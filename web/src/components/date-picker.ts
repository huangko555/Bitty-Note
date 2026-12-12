import { addDays, dateLabel, isDate, localDay, monthLabel, moveMonth, watchLocalDay } from "../editor/calendar";
import type { EditorController } from "../editor/editor";
import { t } from "../i18n";
import { icon } from "./icons";

type DatePickerOptions = {
  toolbar: HTMLElement;
  getEditor: () => EditorController | null;
  locked: () => boolean;
  beforeOpen: () => void;
};

export function createDatePicker({ toolbar, getEditor, locked, beforeOpen }: DatePickerOptions) {
  const page = toolbar.parentElement!;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "insert-date-button";
  button.innerHTML = icon("calendar");
  button.title = t("insertDate");
  button.setAttribute("aria-label", button.title);
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-expanded", "false");
  toolbar.append(button);

  const panel = document.createElement("section");
  panel.className = "date-picker";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", t("chooseDate"));
  panel.hidden = true;
  page.insertBefore(panel, toolbar);
  let target: HTMLTimeElement | undefined;
  let cursor = "";
  let stopClock: (() => void) | undefined;

  function position() {
    if (panel.hidden) return;
    const bounds = page.getBoundingClientRect();
    const anchor = (target ?? button).getBoundingClientRect();
    const x = (target ? anchor.left : anchor.right - panel.offsetWidth) - bounds.left;
    panel.style.left = `${Math.max(8, Math.min(x, bounds.width - panel.offsetWidth - 8))}px`;
    panel.style.removeProperty("bottom");
    if (!target) return;
    const floor = bounds.bottom - toolbar.offsetHeight - 6;
    const below = anchor.bottom + 6;
    const above = anchor.top - 6 - panel.offsetHeight;
    // Keep the selected date visible when possible. Very short notes use
    // the same bottom alignment as the toolbar.
    const top = below + panel.offsetHeight <= floor ? below : above;
    if (top >= bounds.top + 6 && top + panel.offsetHeight <= floor) {
      panel.style.bottom = `${bounds.bottom - top - panel.offsetHeight}px`;
    }
  }

  function draw(focus: "day" | "prev" | "next") {
    const today = localDay();
    const first = cursor.slice(0, 8) + "01";
    const last = new Date(first);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    const startColumn = (new Date(first).getUTCDay() + 6) % 7 + 1;
    const cells: string[] = [];
    for (let day = 1; day <= last.getUTCDate(); day++) {
      const value = first.slice(0, 8) + String(day).padStart(2, "0");
      const label = dateLabel(value, today, true);
      cells.push(`<button type="button" data-day="${value}" aria-label="${label}"
        ${day === 1 ? `style="grid-column:${startColumn}"` : ""}
        ${value === today ? 'aria-current="date"' : ""}
        aria-pressed="${value === target?.dateTime}" tabindex="${cursor === value ? 0 : -1}">${day}</button>`);
    }
    panel.innerHTML = `
      <div class="date-shortcuts">
        <button type="button" data-offset="0">${t("dateToday")}</button>
        <button type="button" data-offset="1">${t("dateTomorrow")}</button>
        <button type="button" data-offset="3">${t("dateInThreeDays")}</button>
      </div>
      <div class="date-month">
        <strong aria-live="polite">${monthLabel(cursor)}</strong>
        <button type="button" data-month="-1" aria-label="${t("previousMonth")}" ${first === "0001-01-01" ? "disabled" : ""}>${icon("chevronUp")}</button>
        <button type="button" data-month="1" aria-label="${t("nextMonth")}" ${first === "9999-12-01" ? "disabled" : ""}>${icon("chevronDown")}</button>
      </div>
      <div class="date-week" aria-hidden="true">${t("calendarWeek").split(" ").map(day => `<span>${day}</span>`).join("")}</div>
      <div class="date-days">${cells.join("")}</div>
      ${target ? `<button type="button" class="date-remove">${t("removeDate")}</button>` : ""}`;
    position();
    const selector = focus === "day" ? '[tabindex="0"]' : `[data-month="${focus === "prev" ? -1 : 1}"]`;
    panel.querySelector<HTMLButtonElement>(selector)?.focus({ preventScroll: true });
  }

  function close(restoreFocus = true) {
    if (panel.hidden) return;
    stopClock?.();
    stopClock = undefined;
    panel.hidden = true;
    // A queued WebView2 accessibility click can outlive the dialog. Detach
    // its buttons before releasing the date they were meant to edit.
    panel.replaceChildren();
    button.setAttribute("aria-expanded", "false");
    target?.removeAttribute("aria-expanded");
    target = undefined;
    if (restoreFocus) getEditor()?.focus();
  }

  function toggle(chip?: HTMLTimeElement) {
    if (locked()) return;
    if (!panel.hidden && chip === target) return close();
    close(false);
    beforeOpen();
    target = chip;
    cursor = target?.dateTime ?? localDay();
    (target ?? button).setAttribute("aria-expanded", "true");
    panel.hidden = false;
    draw("day");
    stopClock = watchLocalDay(today => {
      // Don't rebuild the grid or move keyboard focus when the clock rolls over.
      panel.querySelector('[aria-current="date"]')?.removeAttribute("aria-current");
      panel.querySelector(`[data-day="${today}"]`)?.setAttribute("aria-current", "date");
    });
  }

  function choose(date: string | null) {
    if (!locked()) getEditor()?.setDate(date, target);
    close();
  }

  button.addEventListener("click", () => toggle());
  panel.addEventListener("focusout", event => {
    if (event.relatedTarget instanceof Node && !panel.contains(event.relatedTarget)) close(false);
  });
  panel.addEventListener("click", (event) => {
    const control = (event.target as Element).closest("button");
    if (panel.hidden || !control || !panel.contains(control)) return;
    const { day, offset, month } = control.dataset;
    if (month) {
      cursor = moveMonth(cursor, Number(month));
      draw(month === "-1" ? "prev" : "next");
    } else if (day) choose(day);
    else if (offset !== undefined) choose(addDays(localDay(), Number(offset)));
    else if (control.classList.contains("date-remove")) choose(null);
  });
  panel.addEventListener("keydown", (event) => {
    if (!(event.target instanceof HTMLButtonElement) || !event.target.dataset.day) return;
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    const offset = offsets[event.key];
    const next = offset ? addDays(cursor, offset)
      : event.key === "PageUp" ? moveMonth(cursor, -1)
      : event.key === "PageDown" ? moveMonth(cursor, 1) : null;
    if (!next) return;
    event.preventDefault();
    if (!isDate(next)) return;
    cursor = next;
    draw("day");
  });
  const openChip = (event: MouseEvent | KeyboardEvent) => {
    if (event instanceof KeyboardEvent && !["Enter", " "].includes(event.key)) return;
    const chip = (event.target as Element).closest<HTMLTimeElement>(".date-chip");
    if (!chip) return;
    event.preventDefault();
    event.stopPropagation();
    toggle(chip);
  };
  page.addEventListener("click", openChip, true);
  page.addEventListener("keydown", openChip, true);
  window.addEventListener("resize", position);
  return {
    isOpen: () => !panel.hidden,
    close,
    outsidePress(node: Node) {
      if (!panel.contains(node) && !button.contains(node) && !target?.contains(node)) close(false);
    },
    destroy() {
      close(false);
      page.removeEventListener("click", openChip, true);
      page.removeEventListener("keydown", openChip, true);
      window.removeEventListener("resize", position);
      panel.remove();
    },
  };
}
