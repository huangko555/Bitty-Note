import type { AppConfig, UpdateState } from "../types";
import { escapeHtml, icon } from "../components/icons";
import { showError, showToast } from "../components/toast";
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
    if (updateState.status === "error") return t("retryUpdate");
    return updateState.status === "available" ? t("update") : t("checkUpdate");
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

  function showAgentSetup(): void {
    const content = document.createElement("div");
    content.className = "agent-setup";
    content.innerHTML = `
      <h3>${t("agentFolder")}</h3>
      <p>${t("agentHint")}</p>
      <div><button class="button" data-action="agent-instructions">${t("agentInstructions")}</button>
      <button class="button" data-action="agent-folder">${t("agentDirectory")}</button></div>
      <h3>${t("agentGlobal")}</h3>
      <p data-agent-status role="status">${t("agentDetail")}</p>
      <button class="button" data-action="agent-install">${t("agentInstall")}</button>
      <button class="button" data-action="skill-prompt" title="${t("getSkillPrompt")}">${t("agentOther")}</button>`;
    const bind = (name: string, action: () => Promise<void>) => {
      const button = content.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)!;
      button.addEventListener("click", async () => {
        button.disabled = true;
        try { await action(); }
        catch (error) { showError(error); }
        finally { button.disabled = false; }
      });
    };
    bind("agent-folder", () => api.openDirectory(config.save_dir));
    bind("agent-instructions", () => api.openAgentInstructions());
    bind("agent-install", async () => {
      const result = await api.installAgentSkill();
      content.querySelector("[data-agent-status]")!.textContent =
        t(result === "installed" ? "agentReady" : "agentExisting");
      content.querySelector('[data-action="agent-install"]')!.remove();
    });
    content.querySelector('[data-action="skill-prompt"]')!.addEventListener("click", showSkillInstallPrompt);
    modal({ title: t("skill"), className: "agent-panel", message: content, actions: [{ label: t("acknowledge"), run: () => {} }] });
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
      if (!document.querySelector(".update-status")) showToast(t("updateFailed"), "warning");
      return;
    }
    if (state.status !== "available" || config.auto_update) return;
    notifiedUpdateVersion = notification;
    showToast(t("updateAvailable", { version: state.available_version }));
  }

  let requestId = 0;
  let snapshotId = 0;
  let manual = false;
  let poll: number | undefined;
  let deadline: number | undefined;
  let failure = "";

  function busy(state: UpdateState): boolean {
    return state.status === "checking" || state.status === "downloading";
  }

  function renderUpdate(): void {
    syncUpdateIndicators();
    const button = document.querySelector<HTMLButtonElement>(".settings-page .update-button");
    const status = document.querySelector<HTMLElement>(".settings-page .update-status");
    window.clearTimeout(poll);
    if (!button || !status) return;
    const { progress, available_version, downloaded } = updateState;
    const checking = updateState.status === "checking";
    const downloading = updateState.status === "downloading";
    const message = downloading && downloaded ? t("updateRestarting")
      : checking ? t("checkingUpdate")
      : downloading ? (progress == null ? t("downloadingUpdate") : t("updateProgress", { percent: progress }))
      : failure || (updateState.status === "error" ? t("updateRetry")
        : downloaded && available_version ? t("updateReady", { version: available_version }) : "");
    if (status.textContent !== message) status.textContent = message;
    status.classList.toggle("warning", updateState.status === "error");
    button.disabled = manual || busy(updateState);
    button.classList.toggle("is-checking", checking);
    button.classList.toggle("is-downloading", downloading);
    button.title = busy(updateState) ? message : updateButtonText();
    button.setAttribute("aria-label", button.title);
    if (busy(updateState)) {
      poll = window.setTimeout(() => {
        if (button.isConnected) void refreshUpdateState();
      }, 500);
    }
  }

  // Limit silence, not total transfer time. A slow download can keep progressing.
  function setState(state: UpdateState): void {
    const changed = state.status !== updateState.status || state.progress !== updateState.progress;
    updateState = state;
    config.auto_update = state.auto_update;
    if (!busy(state) || (!manual && !document.querySelector(".settings-page"))) {
      window.clearTimeout(deadline);
      deadline = undefined;
    } else if (changed || deadline === undefined) {
      window.clearTimeout(deadline);
      const checking = state.status === "checking";
      deadline = window.setTimeout(() => {
        if (!manual && !document.querySelector(".settings-page")) {
          deadline = undefined;
          return;
        }
        ++requestId;
        ++snapshotId;
        manual = false;
        failure = t(checking ? "updateTimeout" : "updateStalled");
        setState({ ...updateState, status: "error" });
      }, checking ? 45_000 : 90_000);
    }
    renderUpdate();
  }

  async function refreshUpdateState(): Promise<void> {
    const id = ++snapshotId;
    try {
      const state = await api.getUpdateState();
      // A manual action owns its final result. Polls only report intermediate progress.
      if (id !== snapshotId) return;
      if (manual && !busy(state)) {
        renderUpdate();
        return;
      }
      failure = "";
      setState(state);
      if (!manual) showAvailableUpdateOnce(state);
    } catch {
      if (id === snapshotId && busy(updateState)) renderUpdate();
    }
  }

  async function runUpdate(): Promise<void> {
    if (manual || busy(updateState)) return;
    const previous = updateState;
    const store = previous.status === "store";
    const install = !!previous.available_version && ["available", "error"].includes(previous.status);
    const id = ++requestId;
    ++snapshotId;
    manual = true;
    failure = "";
    if (store) renderUpdate();
    else setState({ ...previous, status: install ? "downloading" : "checking", progress: null });
    try {
      const state = await (store || install ? api.installUpdate() : api.checkUpdate(true));
      if (id !== requestId) return;
      ++snapshotId;
      setState(state);
      if (store) showToast(t("storeOpened"));
      else if (busy(state)) return;
      else if (state.status === "unsupported") showToast(t("updateUnavailable"), "warning");
      else if (state.status === "available" && state.available_version) {
        if (!install) showToast(t("updateAvailable", { version: state.available_version }));
      } else if (state.status === "idle") {
        const demo = import.meta.env.DEV && (import.meta.env.VITE_UPDATE_DEMO === "1"
          || new URLSearchParams(window.location.search).get("update-demo") === "1");
        showToast(demo && install ? t("updateSucceeded", { version: previous.available_version! }) : t("upToDate"));
      }
    } catch (error) {
      if (id !== requestId) return;
      ++snapshotId;
      if (store) {
        showError(error);
        return;
      }
      failure = error instanceof Error && error.name === "UserVisibleError" ? error.message : t("updateRetry");
      setState({ ...previous, status: "error" });
      if (!document.querySelector(".update-status")) showToast(failure, "warning");
    } finally {
      if (id === requestId) {
        manual = false;
        renderUpdate();
      }
    }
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
      <div class="update-status" role="status"></div>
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
        <button class="button" data-action="agent-setup">${t("agentSetup")}</button>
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
    main.querySelector('[data-action="update"]')!.addEventListener("click", runUpdate);
    main.querySelector('[data-action="github"]')?.addEventListener("click", async () => {
      try {
        await api.openProjectHomepage();
      } catch (error) {
        showError(error);
      }
    });
    main.querySelector('[data-action="agent-setup"]')?.addEventListener("click", showAgentSetup);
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
    if (busy(updateState)) setState(updateState);
    else renderUpdate();
    if (!manual && updateState.status !== "store") void refreshUpdateState();
    main.scrollTop = scrollTop;
    attachOverlayScrollbar(main);
  }

  return { renderSettings, refreshUpdateState, updateNeedsAttention, showAvailableUpdateOnce };
}
