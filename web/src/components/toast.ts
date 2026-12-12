import { t } from "../i18n";
import type { RenameFeedbackPlacement } from "../rename-feedback";

export function showToast(
  message: string,
  kind: "info" | "warning" = "info",
  placement: RenameFeedbackPlacement = "default",
  action?: { label: string; run: () => Promise<void> },
): void {
  document.querySelector(".toast")?.remove();
  const toast = document.createElement("div");
  toast.className = `toast ${kind}${placement === "below-title" ? " below-title" : ""}`;
  toast.textContent = message.replace(/[。.!！?？;；]+$/u, "");
  toast.setAttribute("role", kind === "warning" ? "alert" : "status");
  if (action) {
    const button = document.createElement("button");
    button.textContent = action.label;
    button.onclick = async () => {
      button.disabled = true;
      try {
        await action.run();
        toast.remove();
      } catch (error) {
        showError(error);
      }
    };
    toast.classList.add("actionable");
    toast.append(button);
  }
  document.body.append(toast);
  window.setTimeout(() => toast.remove(), action ? 6500 : 3200);
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return t("unknownError");
}

export function showError(error: unknown): void {
  showToast(errorMessage(error), "warning");
}
