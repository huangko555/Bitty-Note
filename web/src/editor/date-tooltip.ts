import { icon } from "../components/icons";
import { fullDateLabel } from "./calendar";

// One floating hint per editor, outside contenteditable and its scroll clip.
export function createDateTooltip() {
  const tip = document.createElement("div");
  tip.className = "date-tooltip";
  tip.setAttribute("role", "tooltip");
  tip.innerHTML = icon("calendar");
  const label = document.createTextNode("");
  tip.append(label);
  const events = new AbortController();
  const { signal } = events;
  let target: HTMLTimeElement | undefined;
  let timer: number | undefined;

  function hide() {
    if (!target) return;
    target = undefined;
    window.clearTimeout(timer);
    tip.remove();
  }

  function show(chip: HTMLTimeElement) {
    if (!chip.isConnected || chip.hasAttribute("aria-expanded")) return hide();
    const anchor = chip.getBoundingClientRect();
    if (!anchor.width) return hide();
    label.data = fullDateLabel(chip.dateTime);
    document.body.append(tip);
    const centered = anchor.left + (anchor.width - tip.offsetWidth) / 2;
    const above = anchor.top - tip.offsetHeight - 6;
    tip.style.left = `${Math.max(8, Math.min(centered, window.innerWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${above >= 8 ? above : anchor.bottom + 6}px`;
  }

  function enter(event: Event) {
    const chip = event.target;
    if (!(chip instanceof HTMLTimeElement) || !chip.matches(".date-chip")) return;
    // ProseMirror can replace a date under a stationary pointer without a
    // pointerout. Keep an already visible hint open through that redraw.
    if (chip === target && event.type === "pointerover") return;
    const immediate = event.type === "focusin" || tip.isConnected;
    hide();
    target = chip;
    if (immediate) show(chip);
    else timer = window.setTimeout(() => show(chip), 280);
  }

  function leave(event: Event) {
    if (event.target === target) hide();
  }

  return {
    hide,
    attach(editor: HTMLElement) {
      editor.addEventListener("pointerover", enter, { signal });
      editor.addEventListener("pointerout", leave, { signal });
      editor.addEventListener("focusin", enter, { signal });
      editor.addEventListener("focusout", leave, { signal });
      window.addEventListener("pointerdown", hide, { capture: true, signal });
      window.addEventListener("keydown", hide, { capture: true, signal });
      window.addEventListener("scroll", hide, { capture: true, signal });
      window.addEventListener("resize", hide, { signal });
      window.addEventListener("blur", hide, { signal });
    },
    destroy() {
      events.abort();
      hide();
    },
  };
}
