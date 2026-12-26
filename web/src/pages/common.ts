import type { AppConfig, NoteBackground } from "../types";
import type { createDialogs } from "../components/dialog";
import { type DesktopApi } from "../api";
import { t } from "../i18n";
import { escapeHtml, icon } from "../components/icons";

export function noteListTitle(name: string, archived = false) {
  const stem = escapeHtml(name.replace(/\.md$/i, ""));
  if (archived || name.toLowerCase() !== "agents.md") return { html: stem, hint: "" };
  const hint = t("agentGuide");
  return {
    html: `${stem}<span class="agent-guide-badge" aria-hidden="true" title="${escapeHtml(hint)}">${icon("bot")}</span>`,
    hint,
  };
}

export const NOTE_BACKGROUND_OPTIONS: {
  value: NoteBackground;
  label: Parameters<typeof t>[0];
}[] = [
  { value: "default", label: "defaultBackground" },
  { value: "sand", label: "sandBackground" },
  { value: "peach", label: "peachBackground" },
  { value: "rose", label: "roseBackground" },
  { value: "lavender", label: "lavenderBackground" },
  { value: "sky", label: "skyBackground" },
  { value: "mint", label: "mintBackground" },
  { value: "gray", label: "grayBackground" },
];

export function noteBackground(value: unknown): NoteBackground {
  return NOTE_BACKGROUND_OPTIONS.some((option) => option.value === value)
    ? value as NoteBackground
    : "default";
}

export function labelControls(root: HTMLElement): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>("button[aria-label]:not([title])")) {
    button.title = button.getAttribute("aria-label") ?? "";
  }
}


export type PageTools = {
  api: DesktopApi;
  config: AppConfig;
  modal: ReturnType<typeof createDialogs>["modal"];
  pageShell: (title: string, back: (() => void) | null, quiet?: boolean, showUpdateOnBack?: boolean) => HTMLElement;
  reportCurrentUpdateReadiness: () => void;
  attachOverlayScrollbar: (scroller: HTMLElement) => void;
};
