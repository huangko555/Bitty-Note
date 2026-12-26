import { readStyles } from "./test-support/read-styles";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DesktopApi } from "./api";
import type { BootstrapData } from "./types";

const { connectApi } = vi.hoisted(() => ({
  connectApi: vi.fn(),
}));

vi.mock("./api", () => ({ connectApi }));

const bootstrap: BootstrapData = {
  config: {
    save_dir: "C:\\Notes",
    language: "zh-CN",
    autostart: false,
    always_on_top: false,
    window_x: null,
    window_y: null,
    window_width: 350,
    window_height: 530,
    note_window_sizes: {},
    editor_font: "DengXian",
    editor_font_size: 14,
    heading_divider: true,
    editor_highlight_color: "#456FC4",
    text_highlight_color: "green",
    auto_update: true,
    last_update_check_ms: null,
    available_version: null,
    downloaded_update_version: null,
    pending_update_version: null,
    automatic_update_error_version: null,
  },
  notes: [],
  system_fonts: [],
  app_version: "1.6.0",
  update_state: { status: "idle", available_version: null, auto_update: true },
  update_result: null,
  window_role: "main",
  initial_note: null,
};

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

describe("Skill settings", () => {
  const writeText = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    document.body.innerHTML = '<div id="app"></div>';
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    connectApi.mockReset();
    writeText.mockClear();
    document.body.replaceChildren();
  });

  it("shows and copies the GitHub installation prompt", async () => {
    const api = {
      bootstrap: vi.fn().mockResolvedValue(bootstrap),
      openAgentInstructions: vi.fn().mockResolvedValue(undefined),
      installAgentSkill: vi.fn().mockResolvedValue("installed"),
      openDirectory: vi.fn().mockResolvedValue(undefined),
      getAlwaysOnTop: vi.fn().mockResolvedValue(false),
      checkUpdate: vi.fn().mockResolvedValue(bootstrap.update_state),
    } as unknown as DesktopApi;
    connectApi.mockResolvedValue(api);

    await import("./main");
    await vi.waitFor(() => expect(document.querySelector('[data-action="settings"]')).not.toBeNull());
    document.querySelector<HTMLButtonElement>('[data-action="settings"]')!.click();

    expect(document.querySelector("#skill-setting-title")?.textContent).toBe("用 AI 管理便签");
    const click = (name: string) => document.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)!.click();
    click("agent-setup");
    expect(api.installAgentSkill).not.toHaveBeenCalled();
    click("agent-instructions");
    expect(api.openAgentInstructions).toHaveBeenCalledOnce();
    click("agent-folder");
    expect(api.openDirectory).toHaveBeenCalledWith("C:\\Notes");
    click("agent-install");
    await vi.waitFor(() => expect(document.querySelector("[data-agent-status]")?.textContent).toContain("已安装"));
    expect(api.installAgentSkill).toHaveBeenCalledOnce();
    expect(writeText).not.toHaveBeenCalled();
    click("skill-prompt");

    expect(document.querySelector(".modal-panel > h2")).toBeNull();
    expect(document.querySelector(".skill-prompt-instructions")?.textContent).toBe(
      "请将提示词发送给你的 AI Agent",
    );
    const prompt = document.querySelector(".skill-prompt-text")?.textContent ?? "";
    expect(prompt).toContain("https://github.com/huangko555/Bitty-Note/tree/main/skills/bitty-note");
    expect(prompt).toContain("保留目录中的全部文件");

    const copyButton = Array.from(document.querySelectorAll<HTMLButtonElement>(".modal-actions button"))
      .find((button) => button.textContent === "复制提示词")!;
    copyButton.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.not.stringContaining("请将下面的安装提示词")));
    await vi.waitFor(() => expect(document.querySelector(".modal-backdrop")).toBeNull());

    expect(document.querySelector(".toast")?.textContent).toBe("已复制安装提示词");
  });

  it("uses the same embedded UI font treatment as the existing settings", () => {
    const styles = readStyles();

    expect(styles).toContain('url("../assets/fonts/SarasaUiSC-Regular.woff2")');
    expect(styles).toContain('url("../assets/fonts/SarasaUiSC-SemiBold.woff2")');
    expect(styles).toMatch(
      /\.skill-setting-card h2\s*\{[^}]*font-family:\s*"Bitty UI", sans-serif;[^}]*font-size:\s*13px;[^}]*font-weight:\s*500;/s,
    );
    expect(styles).toMatch(
      /\.skill-prompt-content\s*\{[^}]*font-family:\s*"Bitty UI", sans-serif;/s,
    );
  });
});
