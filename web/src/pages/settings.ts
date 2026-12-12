import type { AppConfig, UpdateState } from "../types";
import { escapeHtml, icon } from "../components/icons";
import { showError, showToast, errorMessage } from "../components/toast";
import { setLanguage, t } from "../i18n";
import { labelControls, type PageTools } from "./common";

type SettingsOptions = PageTools & {
  appVersion: string;
  updateState: UpdateState;
  renderHome: () => Promise<void>;
  applyEditorAppearance: () => void;
};

export function createSettings({
  api, config, modal, appVersion, updateState, applyEditorAppearance, attachOverlayScrollbar,
  pageShell, renderHome, reportCurrentUpdateReadiness,
}: SettingsOptions) {
  const BITTY_NOTE_SKILL_URL = "https://github.com/huangko555/Bitty-Note/tree/main/skills/bitty-note";
  let notifiedUpdateVersion: string | null = null;

  function updateButtonText(): string {
    if (updateState.status === "store") return t("storeUpdates");
    return ["available", "error"].includes(updateState.status) ? t("update") : t("checkUpdate");
  }

  function updateNeedsAttention(): boolean {
    return updateState.status === "error"
      || (!config.auto_update && updateState.status === "available");
  }

  function syncUpdateIndicators(): void {
    document.querySelectorAll(".update-indicator").forEach((element) => {
      element.classList.toggle("has-update", updateNeedsAttention());
    });
  }

  function skillInstallPrompt(): string {
    return t("skillInstallPrompt", { url: BITTY_NOTE_SKILL_URL });
  }

  function showSkillInstallPrompt(): void {
    const prompt = skillInstallPrompt();
    const content = document.createElement("div");
    content.className = "skill-prompt-content";
    const instructions = document.createElement("p");
    instructions.className = "skill-prompt-instructions";
    instructions.textContent = t("skillPromptInstructions");
    const promptText = document.createElement("div");
    promptText.className = "skill-prompt-text";
    promptText.textContent = prompt;
    content.append(instructions, promptText);
    modal({
      message: content,
      actions: [
        { label: t("cancel"), run: () => {} },
        {
          label: t("copyPrompt"),
          kind: "primary",
          run: async () => {
            await navigator.clipboard.writeText(prompt);
            showToast(t("promptCopied"));
          },
        },
      ],
    });
  }

  function showAvailableUpdateOnce(state: UpdateState): void {
    if (!state.available_version) return;
    const notification = `${state.status}:${state.available_version}`;
    if (notifiedUpdateVersion === notification) return;
    if (state.status === "error") {
      notifiedUpdateVersion = notification;
      showToast(t("updateFailed"), "warning");
      return;
    }
    if (state.status !== "available" || config.auto_update) return;
    notifiedUpdateVersion = notification;
    showToast(t("updateAvailable", { version: state.available_version }));
  }

  async function refreshUpdateState(force = false): Promise<UpdateState> {
    updateState = await (force ? api.checkUpdate(true) : api.getUpdateState());
    config.auto_update = updateState.auto_update;
    syncUpdateIndicators();
    const updateButton = document.querySelector<HTMLElement>(".update-button");
    updateButton?.setAttribute("aria-label", updateButtonText());
    updateButton?.setAttribute("title", updateButtonText());
    if (!force) showAvailableUpdateOnce(updateState);
    return updateState;
  }

  async function renderSettings(): Promise<void> {
    reportCurrentUpdateReadiness();
    const scrollTop = document.querySelector(".settings-page")?.scrollTop ?? 0;
    const shell = pageShell("", renderHome, false, false);
    const main = document.createElement("main");
    main.className = "settings-page";
    main.innerHTML = `
      <div class="settings-heading">
        <div class="settings-title"><h1>${t("settingsTitle")}</h1><span>v${appVersion}</span></div>
        <div class="settings-actions">
          <button class="button compact-button update-button update-indicator ${updateNeedsAttention() ? "has-update" : ""}" data-action="update" aria-label="${updateButtonText()}" title="${updateButtonText()}">${icon("update")}<span class="update-dot" aria-hidden="true"></span></button>
          <button class="button compact-button github-button" data-action="github" aria-label="${t("openGithub")}" title="${t("openGithub")}">${icon("github")}</button>
        </div>
      </div>
      <section class="setting-card preferences">
        <div class="toggle-row language-row">
          <label for="language-select">${t("language")}</label>
          <select id="language-select" class="font-select language-select" aria-label="${t("chooseLanguage")}">
            <option value="system">${t("languageSystem")}</option>
            <option value="en">${t("english")}</option>
            <option value="zh-CN">${t("simplifiedChinese")}</option>
          </select>
        </div>
        <div class="toggle-row language-row">
          <label for="theme">${t("theme")}</label>
          <select id="theme" class="font-select">
            <option value="system">${t("themeSystem")}</option>
            <option value="light">${t("themeLight")}</option>
            <option value="dark">${t("themeDark")}</option>
          </select>
        </div>
        <div class="toggle-row">
          <label for="compact-list">${t("compact")}</label>
          <input id="compact-list" type="checkbox" ${config.compact_list ? "checked" : ""}>
        </div>
      </section>
      <section class="setting-card skill-setting-card" aria-labelledby="skill-setting-title">
        <h2 id="skill-setting-title">${t("skill")}</h2>
        <button class="button" data-action="skill-prompt">${t("getSkillPrompt")}</button>
      </section>
      <button class="setting-card tips-row" data-action="tips">${t("tips")}${icon("chevronDown")}</button>
      <section class="setting-card preferences">
        <div class="toggle-row">
          <label for="autostart">${t("autostart")}</label>
          <input id="autostart" type="checkbox" ${config.autostart ? "checked" : ""} />
        </div>
        ${!["store", "unsupported"].includes(updateState.status) ? `
          <div class="toggle-row auto-update-row">
            <label for="auto-update">${t("autoUpdate")}</label>
            <input id="auto-update" type="checkbox" ${config.auto_update ? "checked" : ""} />
            <p>${t("autoUpdateDescription")}</p>
          </div>` : updateState.status === "store" ? `
          <div class="store-row"><label>${t("storeManagedUpdates")}</label><p>${t("storeManagedUpdatesDescription")}</p></div>` : ""}
      </section>
      <section class="setting-card">
        <label>${t("markdownPath")}</label>
        <div class="path-row"><input type="text" aria-label="${t("markdownPath")}" readonly value="${escapeHtml(config.save_dir)}" /><button class="button" data-action="browse">${t("changeFolder")}</button><button class="button" data-action="open-directory">${t("open")}</button></div>
      </section>`;
    const theme = main.querySelector<HTMLSelectElement>("#theme")!;
    const compact = main.querySelector<HTMLInputElement>("#compact-list")!;
    theme.value = config.theme ?? "system";
    const updateAppearance = async () => {
      theme.disabled = compact.disabled = true;
      try {
        const choice = theme.value as NonNullable<AppConfig["theme"]>;
        await api.setAppearance(choice, compact.checked);
        config.theme = choice;
        config.compact_list = compact.checked;
        applyEditorAppearance();
      } catch (error) {
        theme.value = config.theme ?? "system";
        compact.checked = Boolean(config.compact_list);
        showError(error);
      } finally {
        theme.disabled = compact.disabled = false;
      }
    };
    theme.onchange = compact.onchange = updateAppearance;
    main.querySelector('[data-action="tips"]')?.addEventListener("click", () => {
      const tips = document.createElement("div");
      tips.className = "tips-content";
      const shortcuts = [
        ["Ctrl + N", t("createNote")], ["Ctrl + W", t("closeNoteWindow")], ["F2", t("rename")],
        ["Ctrl + Enter", t("tipsTask")], ["Alt + ↑ / ↓", t("tipsMove")], ["Alt + ← / →", t("tipsFold")],
      ];
      tips.innerHTML = `<div class="shortcuts">${shortcuts.map(([key, label]) =>
        `<kbd>${key}</kbd><span>${label}</span>`).join("")}</div>
        <p>${t("tipsMenu")}</p><p>${t("tipsOpen")}</p><p>${t("tipsCard")}</p><p>${t("tipsDrag")}</p>`;
      modal({ title: t("tips"), message: tips, actions: [{ label: t("acknowledge"), run: () => {} }] });
    });
    const pathInput = main.querySelector<HTMLInputElement>('.path-row input')!;
    const browseButton = main.querySelector<HTMLButtonElement>('[data-action="browse"]')!;
    const openDirectoryButton = main.querySelector<HTMLButtonElement>('[data-action="open-directory"]')!;
    const languageSelect = main.querySelector<HTMLSelectElement>("#language-select")!;
    languageSelect.value = config.language_preference ?? config.language;
    languageSelect.addEventListener("change", async () => {
      const previousLanguage = config.language_preference ?? config.language;
      languageSelect.disabled = true;
      try {
        const preference = languageSelect.value as NonNullable<AppConfig["language_preference"]>;
        config.language = await api.setLanguage(preference);
        config.language_preference = preference;
        setLanguage(config.language);
        await renderSettings();
      } catch (error) {
        languageSelect.value = previousLanguage;
        languageSelect.disabled = false;
        showError(error);
      }
    });
    const showSettingsStatus = (message: string, kind: "info" | "warning" = "info") => {
      showToast(message, kind);
    };
    main.querySelector('[data-action="browse"]')?.addEventListener("click", async () => {
      try {
        const selected = await api.chooseDirectory();
        if (!selected || selected === config.save_dir) return;
        browseButton.disabled = true;
        openDirectoryButton.disabled = true;
        const preview = await api.previewMigration(selected);
        if (!main.isConnected) return;
        const renamedList = (pairs: [string, string][]) => pairs.map(([a, b]) => `${a} → ${b}`).join("\n");
        const summary = [
          t("moveCounts", { notes: preview.note_count, archive: preview.archive_count }),
          selected,
          preview.renamed_files.length ? t("moveRenamed", { count: preview.renamed_files.length }) : "",
          renamedList(preview.renamed_files), t("moveExplain"),
        ].filter(Boolean).join("\n\n");
        modal({ title: t("moveTitle"), message: summary, actions: [
          { label: t("cancel"), run: () => {} },
          { label: t("moveConfirm"), kind: "primary", run: async () => {
            const result = await api.migrateDirectory(selected, preview);
            config.save_dir = pathInput.value = selected;
            const renamed = result.renamed_files ?? [];
            const details = [
              t("moveResult", { count: result.copied_count, recycled: result.recycled_count }),
              renamed.length ? t("renamed") + "\n" + renamedList(renamed) : "",
              result.retained_files.length ? t("retained") + "\n" + result.retained_files.join("\n") : "",
            ];
            modal({ title: t("pathChanged"), message: details.filter(Boolean).join("\n\n"),
              actions: [{ label: t("acknowledge"), run: () => {} }] });
          } },
        ] });
      } catch (error) {
        showError(error);
      } finally {
        browseButton.disabled = false;
        openDirectoryButton.disabled = false;
      }
    });
    const updateButton = main.querySelector<HTMLButtonElement>('[data-action="update"]')!;
    updateButton.addEventListener("click", async () => {
      const installingAvailableUpdate = ["available", "error"].includes(updateState.status);
      updateButton.disabled = true;
      try {
        if (updateState.status === "store") {
          await api.installUpdate();
          showSettingsStatus(t("storeOpened"));
          return;
        }
        if (["available", "error"].includes(updateState.status)) {
          const installedVersion = updateState.available_version;
          updateButton.setAttribute("aria-label", t("downloadingUpdate"));
          updateButton.setAttribute("title", t("downloadingUpdate"));
          updateButton.classList.add("is-downloading");
          document.querySelectorAll(".update-indicator").forEach((element) => {
            element.classList.remove("has-update");
          });
          showSettingsStatus(t("downloadingUpdate"));
          updateState = await api.installUpdate();
          const updateDemoEnabled = import.meta.env.DEV && (
            import.meta.env.VITE_UPDATE_DEMO === "1"
            || new URLSearchParams(window.location.search).get("update-demo") === "1"
          );
          if (updateDemoEnabled && installedVersion) {
            document.querySelectorAll(".update-indicator").forEach((element) => {
              element.classList.remove("has-update");
            });
            showSettingsStatus(t("updateSucceeded", { version: installedVersion }));
          } else if (updateState.status !== "available") {
            showSettingsStatus(t("upToDate"));
          }
          return;
        }
        updateButton.setAttribute("aria-label", t("checkingUpdate"));
        updateButton.setAttribute("title", t("checkingUpdate"));
        updateButton.classList.add("is-checking");
        const state = await refreshUpdateState(true);
        if (state.status === "available" && state.available_version) {
          showSettingsStatus(t("updateAvailable", { version: state.available_version }));
        } else if (state.status === "unsupported") {
          showSettingsStatus(t("updateUnavailable"), "warning");
        } else {
          showSettingsStatus(t("upToDate"));
        }
      } catch (error) {
        showSettingsStatus(installingAvailableUpdate ? t("updateFailed") : errorMessage(error), "warning");
      } finally {
        updateButton.classList.remove("is-checking");
        updateButton.classList.remove("is-downloading");
        syncUpdateIndicators();
        updateButton.setAttribute("aria-label", updateButtonText());
        updateButton.setAttribute("title", updateButtonText());
        updateButton.disabled = false;
      }
    });
    main.querySelector('[data-action="github"]')?.addEventListener("click", async () => {
      try {
        await api.openProjectHomepage();
      } catch (error) {
        showError(error);
      }
    });
    main.querySelector('[data-action="skill-prompt"]')?.addEventListener("click", showSkillInstallPrompt);
    main.querySelector('[data-action="open-directory"]')?.addEventListener("click", async () => {
      try {
        await api.openDirectory(config.save_dir);
      } catch (error) {
        showError(error);
      }
    });
    const autostartToggle = main.querySelector<HTMLInputElement>("#autostart")!;
    autostartToggle.addEventListener("change", async () => {
      const previous = config.autostart;
      const next = autostartToggle.checked;
      if (next === previous) return;
      autostartToggle.disabled = true;
      try {
        await api.setAutostart(next);
        config.autostart = next;
      } catch (error) {
        autostartToggle.checked = previous;
        showError(error);
      } finally {
        autostartToggle.disabled = false;
      }
    });
    const autoUpdateToggle = main.querySelector<HTMLInputElement>("#auto-update");
    autoUpdateToggle?.addEventListener("change", async () => {
      const previous = config.auto_update;
      const next = autoUpdateToggle.checked;
      if (next === previous) return;
      autoUpdateToggle.disabled = true;
      try {
        config.auto_update = await api.setAutoUpdate(next);
        updateState.auto_update = config.auto_update;
        syncUpdateIndicators();
      } catch (error) {
        autoUpdateToggle.checked = previous;
        showError(error);
      } finally {
        autoUpdateToggle.disabled = false;
      }
    });
    shell.append(main);
    labelControls(main);
    main.scrollTop = scrollTop;
    attachOverlayScrollbar(main);
  }

  return { renderSettings, refreshUpdateState, updateNeedsAttention, showAvailableUpdateOnce };
}
