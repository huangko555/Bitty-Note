import { t } from "../i18n";
import { clearRenameFailure, showRenameFailure } from "../rename-feedback";
import { errorMessage, showError, showToast } from "./toast";

type Action = {
  label: string;
  kind?: "primary" | "danger";
  id?: string;
  keepOpen?: boolean;
  run: () => void | Promise<void>;
};

export interface DialogOptions {
  title?: string;
  message: string | HTMLElement;
  actions: Action[];
  onError?: (error: unknown) => void;
  className?: string;
}

export function createDialogs(onChange: () => void) {
  let previousFocus: HTMLElement | null = null;

  function modal(options: DialogOptions): void {
    const previous = document.querySelector(".modal-backdrop");
    if (!previous) previousFocus = document.activeElement as HTMLElement | null;
    previous?.remove();
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    const panel = document.createElement("section");
    panel.className = `modal-panel ${options.className ?? ""}`;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", options.title ?? t("skill"));
    panel.tabIndex = -1;
    if (options.title) {
      const heading = document.createElement("h2");
      heading.textContent = options.title;
      panel.append(heading);
    }
    const message = typeof options.message === "string" ? document.createElement("p") : options.message;
    if (typeof options.message === "string") message.textContent = options.message;
    const actions = document.createElement("div");
    actions.className = "modal-actions";
    let busy = false;
    const controls = () => [...panel.querySelectorAll<HTMLElement>(
      'button:enabled, input:enabled, select:enabled, [tabindex="0"], a[href]',
    )];

    for (const action of options.actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `button ${action.kind ?? ""}`;
      if (action.id) {
        button.id = `dialog-${action.id}`;
        button.dataset.action = action.id;
      }
      else if (action.label === t("cancel") || action.label === t("acknowledge")) button.dataset.action = "cancel";
      button.textContent = action.label;
      button.addEventListener("click", async () => {
        if (busy) return;
        busy = true;
        const enabled = [...panel.querySelectorAll<HTMLButtonElement>("button:enabled")];
        for (const control of enabled) control.disabled = true;
        panel.setAttribute("aria-busy", "true");
        try {
          await action.run();
          if (!action.keepOpen && backdrop.isConnected) {
            backdrop.remove();
            onChange();
            if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
            previousFocus = null;
          }
        } catch (error) {
          (options.onError ?? showError)(error);
        } finally {
          busy = false;
          for (const control of enabled) control.disabled = false;
          panel.removeAttribute("aria-busy");
          if (backdrop.isConnected && !panel.contains(document.activeElement)) button.focus();
        }
      });
      actions.append(button);
    }
    panel.append(message, actions);
    panel.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) actions.querySelector<HTMLButtonElement>('[data-action="cancel"]')?.click();
      }
      if (event.key !== "Tab") return;
      const all = controls();
      const current = all.indexOf(document.activeElement as HTMLElement);
      if (!all.length || current < 0 || (event.shiftKey ? current === 0 : current === all.length - 1)) {
        event.preventDefault();
        (all[event.shiftKey ? all.length - 1 : 0] ?? panel).focus();
      }
    });
    backdrop.append(panel);
    document.body.append(backdrop);
    onChange();
    (panel.querySelector<HTMLElement>("input, .primary") ?? controls()[0] ?? panel)
      .focus({ preventScroll: true });
  }

  function showNoteNameDialog(options: {
    title: string;
    defaultName: string;
    confirmLabel: string;
    run: (name: string) => Promise<void>;
    alternate?: { label: string; run: (name: string) => Promise<void> };
    renameFeedback?: boolean;
    onCancel?: () => void;
  }): void {
    const input = document.createElement("input");
    input.type = "text";
    input.id = "note-name-input";
    input.maxLength = 100;
    input.value = options.defaultName.slice(0, 100);
    input.setAttribute("aria-label", t("noteName"));
    input.addEventListener("input", () => clearRenameFailure(input));
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (!event.repeat) input.parentElement?.querySelector<HTMLButtonElement>('[data-action="confirm"]')?.click();
    });
    const submit = (run: (name: string) => Promise<void>) => async () => {
      input.readOnly = true;
      try {
        await run(input.value);
      } finally {
        input.readOnly = false;
      }
    };
    const actions: Action[] = [{ id: "cancel", label: t("cancel"), run: () => options.onCancel?.() }];
    if (options.alternate) actions.push({
      id: "copy-open", label: options.alternate.label, run: submit(options.alternate.run),
    });
    actions.push({ id: "confirm", label: options.confirmLabel, kind: "primary", run: submit(options.run) });
    modal({
      title: options.title, message: input, className: "create-panel", actions,
      onError: (error) => {
        if (options.renameFeedback) {
          showRenameFailure(input, errorMessage(error), "default", (text, placement) => {
            showToast(text, "warning", placement);
          });
        } else {
          showError(error);
        }
        input.focus();
      },
    });
    input.select();
  }

  return { modal, showNoteNameDialog };
}
