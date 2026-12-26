import { escapeHtml, icon, type IconName } from "../components/icons";
import { showError } from "../components/toast";
import { t } from "../i18n";
import type { NoteSummary } from "../types";
import { noteListTitle } from "./common";

interface CardActions {
  open(name: string): Promise<void>;
  context(name: string, x: number, y: number): void;
  primary(name: string): void | Promise<void>;
  confirm(name: string): Promise<void>;
}

function button(action: string, label: string, glyph: IconName, archived: boolean): string {
  const text = escapeHtml(label);
  const style = archived ? "archived-action" : "note-action";
  return `<button class="${style} ${action}-button" data-command="${action}"
    aria-label="${text}" title="${text}">${icon(glyph)}</button>`;
}

function cardControls(name: string, archived: boolean): string {
  return archived
    ? `<div class="archived-note-actions">
        ${button("restore", t("restoreNote", { name }), "undo2", true)}
        ${button("delete", t("deleteNote", { name }), "trash", true)}
      </div>`
    : `<div class="note-card-end"><div class="note-actions">
        ${button("copy", t("copyNote", { name }), "files", false)}
        ${button("archive", t("archiveNote", { name }), "archive", false)}
        ${button("more", t("noteActions", { name }), "more", false)}
      </div></div>`;
}

function card(note: NoteSummary, archived: boolean, deferControls: boolean): string {
  const { name } = note;
  const title = noteListTitle(name, archived);
  const label = escapeHtml(t(archived ? "readOnly" : "openNote", { name }));
  const hint = title.hint ? ` aria-description="${escapeHtml(title.hint)}" title="${escapeHtml(title.hint)}"` : "";
  const summary = `<div class="note-open ${archived ? "archived-note-summary" : "note-summary"}"
      data-command="open" role="button" tabindex="0" aria-label="${label}"${hint}>
    <strong>${title.html}</strong>
    <span>${escapeHtml(note.preview || t("emptyNote"))}</span>
  </div>`;
  return `<article class="note-card${archived ? " archived-note-card" : ""}" data-name="${escapeHtml(name)}"
    data-note-background="${escapeHtml(note.background ?? "default")}">${summary}${deferControls ? "" : cardControls(name, archived)}</article>`;
}

/** One event subscription per action for the entire list. Confirming never rebuilds a page. */
export function renderCards(
  list: HTMLElement, notes: NoteSummary[], actions: CardActions, archived = false, pinnedNames: string[] = [],
): () => void {
  const pinned = new Set(pinnedNames.map((name) => name.toLowerCase()));
  let previous: boolean | undefined;
  // Keep every note keyboard-accessible. In long lists the hidden SVG actions
  // account for most of the DOM, so add those only when a card is visited.
  const deferControls = notes.length > 80;
  const html: string[] = [];
  for (const note of notes) {
    const isPinned = note.pinned ?? pinned.has(note.name.toLowerCase());
    if (!archived && previous !== isPinned) {
      html.push(`<h2 class="note-section-title">${t(isPinned ? "pinnedSection" : "recentlyEdited")}</h2>`);
      previous = isPinned;
    }
    html.push(card(note, archived, deferControls));
  }
  list.innerHTML = html.join("");
  if (deferControls) {
    const reveal = (event: Event) => {
      if (!(event.target instanceof Element)) return;
      const item = event.target.closest<HTMLElement>("article[data-name]");
      if (!item?.dataset.name || item.childElementCount !== 1) return;
      item.insertAdjacentHTML("beforeend", cardControls(item.dataset.name, archived));
    };
    list.addEventListener("pointerover", reveal);
    list.addEventListener("focusin", reveal);
  }
  let active: HTMLButtonElement | null = null;
  let timer: number | null = null;
  const reset = () => {
    if (timer !== null) window.clearTimeout(timer);
    if (active) {
      active.classList.remove("confirm");
      active.innerHTML = icon(archived ? "trash" : "archive");
      active.setAttribute("aria-label", active.title);
    }
    timer = null;
    active = null;
  };
  const nameAt = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>("article[data-name]")?.dataset.name : null;
  list.addEventListener("contextmenu", (event) => {
    const name = nameAt(event.target);
    if (!name) return;
    event.preventDefault();
    actions.context(name, event.clientX, event.clientY);
  });
  list.addEventListener("keydown", (event) => {
    if (!(event.target instanceof HTMLElement) || !event.target.matches(".note-open")) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    event.target.click();
  });
  list.addEventListener("click", async (event) => {
    const name = nameAt(event.target);
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-command]") : null;
    if (!name || !target) return;
    const command = target.dataset.command;
    try {
      if (command === "open") return await actions.open(name);
      if (command === "more") {
        const rect = target.getBoundingClientRect();
        actions.context(name, rect.left, rect.bottom);
        return;
      }
      if (command === "copy" || command === "restore") return await actions.primary(name);
      if (!(target instanceof HTMLButtonElement)) return;
      if (target !== active) {
        reset();
        active = target;
        target.classList.add("confirm");
        target.setAttribute("aria-label", t(archived ? "confirmMoveToRecycleBin" : "confirm"));
        target.innerHTML = icon("check");
        timer = window.setTimeout(reset, 2000);
        return;
      }
      reset();
      target.disabled = true;
      try { await actions.confirm(name); } finally { target.disabled = false; }
    } catch (error) { showError(error); }
  });
  return reset;
}
