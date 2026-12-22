import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DesktopApi } from "./api";
import type { BootstrapData, UpdateState } from "./types";

const { connectApi } = vi.hoisted(() => ({
  connectApi: vi.fn(),
}));

vi.mock("./api", () => ({ connectApi }));

const bootstrap: BootstrapData = {
  config: {
    save_dir: "C:\\Notes",
    language: "en",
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
    auto_update: false,
    last_update_check_ms: null,
    available_version: "1.1.3",
    downloaded_update_version: null,
    pending_update_version: null,
    automatic_update_error_version: null,
  },
  notes: [],
  system_fonts: [],
  app_version: "1.1.2",
  update_state: { status: "available", available_version: "1.1.3", auto_update: false },
  update_result: null,
  window_role: "main",
  initial_note: null,
};

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

describe("available update interaction", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    document.body.innerHTML = '<div id="app"></div>';
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    connectApi.mockReset();
    document.body.replaceChildren();
  });

  async function openSettings(state: UpdateState, overrides: Partial<DesktopApi>) {
    connectApi.mockResolvedValue({
      bootstrap: vi.fn().mockResolvedValue({ ...bootstrap, config: { ...bootstrap.config }, update_state: state }),
      getAlwaysOnTop: vi.fn().mockResolvedValue(false),
      getUpdateState: vi.fn().mockResolvedValue(state),
      ...overrides,
    } as DesktopApi);
    await import("./main");
    await vi.waitFor(() => expect(document.querySelector('[data-action="settings"]')).not.toBeNull());
    document.querySelector<HTMLButtonElement>('[data-action="settings"]')!.click();
    await vi.advanceTimersByTimeAsync(0);
    return document.querySelector<HTMLButtonElement>('[data-action="update"]')!;
  }

  it("ends a stuck check, accepts a retry and ignores the late original response", async () => {
    const idle: UpdateState = { status: "idle", available_version: null, auto_update: false };
    let finish!: (result: UpdateState) => void;
    const checkUpdate = vi.fn().mockImplementationOnce(() => new Promise<UpdateState>(resolve => {
      finish = resolve;
    })).mockResolvedValue(bootstrap.update_state);
    const button = await openSettings(idle, { checkUpdate });
    button.click();
    expect(button.disabled).toBe(true);
    expect(document.querySelector(".update-status")?.textContent).toContain("Checking");
    await vi.advanceTimersByTimeAsync(45_000);
    expect(button.disabled).toBe(false);
    expect(document.querySelector(".update-status")?.textContent).toContain("timed out");
    button.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(checkUpdate).toHaveBeenCalledTimes(2);
    finish(idle);
    await vi.advanceTimersByTimeAsync(0);
    expect(button.title).toBe("Update");
    expect(button.classList.contains("has-update")).toBe(true);
  });

  it("tracks shared download progress, resets the stall timer and stops polling when ready", async () => {
    let state: UpdateState = { ...bootstrap.update_state, status: "downloading", progress: 20 };
    const getUpdateState = vi.fn(async () => state);
    const installUpdate = vi.fn();
    const button = await openSettings(state, { getUpdateState, installUpdate });
    button.click();
    expect(installUpdate).not.toHaveBeenCalled();
    expect(button.title).toContain("20%");
    await vi.advanceTimersByTimeAsync(60_000);
    state = { ...state, progress: 75 };
    await vi.advanceTimersByTimeAsync(45_000);
    expect(button.disabled).toBe(true);
    expect(document.querySelector(".update-status")?.textContent).toContain("75%");
    state = { ...bootstrap.update_state, downloaded: true };
    await vi.advanceTimersByTimeAsync(500);
    expect(button.disabled).toBe(false);
    expect(document.querySelector(".update-status")?.textContent).toContain("v1.1.3 is ready");
    getUpdateState.mockClear();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(getUpdateState).not.toHaveBeenCalled();
  });

  it("restores the button when a download and its progress query both stop responding", async () => {
    const button = await openSettings(bootstrap.update_state, {
      installUpdate: () => new Promise(() => {}),
      getUpdateState: () => new Promise(() => {}),
    });
    button.click();
    await vi.advanceTimersByTimeAsync(90_000);
    expect(button.disabled).toBe(false);
    expect(button.title).toBe("Retry update");
    expect(document.querySelector(".update-status")?.textContent).toContain("No download progress");
  });

  it("shows a persistent download state and restores the available state after failure", async () => {
    let rejectInstall!: (error: Error) => void;
    const installUpdate = vi.fn(() => new Promise<UpdateState>((_resolve, reject) => {
      rejectInstall = reject;
    }));
    const api = {
      bootstrap: vi.fn().mockResolvedValue(bootstrap),
      getAlwaysOnTop: vi.fn().mockResolvedValue(false),
      checkUpdate: vi.fn().mockResolvedValue(bootstrap.update_state),
      installUpdate,
    } as unknown as DesktopApi;
    connectApi.mockResolvedValue(api);

    await import("./main");
    await vi.waitFor(() => expect(document.querySelector('[data-action="settings"]')).not.toBeNull());
    document.querySelector<HTMLButtonElement>('[data-action="settings"]')!.click();
    expect(document.querySelector<HTMLInputElement>("#auto-update")?.checked).toBe(false);

    const updateButton = document.querySelector<HTMLButtonElement>('[data-action="update"]')!;
    updateButton.click();
    updateButton.click();

    expect(installUpdate).toHaveBeenCalledTimes(1);
    expect(updateButton.disabled).toBe(true);
    expect(updateButton.classList.contains("is-downloading")).toBe(true);
    expect(updateButton.classList.contains("has-update")).toBe(false);
    expect(document.querySelector(".update-status")?.textContent).toBe("Downloading update, please wait");

    rejectInstall(new Error("network failed"));
    await vi.waitFor(() => expect(updateButton.disabled).toBe(false));

    expect(updateButton.classList.contains("is-downloading")).toBe(false);
    expect(updateButton.classList.contains("has-update")).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(document.querySelector(".update-status.warning")?.textContent).toBe(
      "Update failed. Check your network or proxy and retry.",
    );
    expect(document.querySelector(".toast")).toBeNull();
    expect(updateButton.title).toBe("Retry update");
    updateButton.click();
    expect(installUpdate).toHaveBeenCalledTimes(2);
  }, 10_000);

  it("keeps the Microsoft Store update flow unchanged", async () => {
    const storeBootstrap: BootstrapData = {
      ...bootstrap,
      config: { ...bootstrap.config, available_version: null },
      update_state: { status: "store", available_version: null, auto_update: false },
    };
    const installUpdate = vi.fn().mockResolvedValue(storeBootstrap.update_state);
    const api = {
      bootstrap: vi.fn().mockResolvedValue(storeBootstrap),
      getAlwaysOnTop: vi.fn().mockResolvedValue(false),
      checkUpdate: vi.fn().mockResolvedValue(storeBootstrap.update_state),
      installUpdate,
    } as unknown as DesktopApi;
    connectApi.mockResolvedValue(api);

    await import("./main");
    await vi.waitFor(() => expect(document.querySelector('[data-action="settings"]')).not.toBeNull());
    document.querySelector<HTMLButtonElement>('[data-action="settings"]')!.click();

    expect(document.querySelector("#auto-update")).toBeNull();
    expect(document.querySelector(".settings-page")?.textContent).toContain(
      "Updates are managed by Microsoft Store",
    );

    const updateButton = document.querySelector<HTMLButtonElement>('[data-action="update"]')!;
    updateButton.click();
    await vi.waitFor(() => expect(installUpdate).toHaveBeenCalledOnce());

    expect(updateButton.classList.contains("is-downloading")).toBe(false);
    expect(document.querySelector(".toast")?.textContent).toBe("Microsoft Store updates opened");
  });

  it("restores the archive button after archiving fails", async () => {
    const note = { name: "Example.md", preview: "Preview", modified_ms: 1 };
    const archiveNote = vi.fn().mockRejectedValue(new Error("Close its other window first."));
    const homeBootstrap: BootstrapData = {
      ...bootstrap,
      notes: [note],
      update_state: { status: "idle", available_version: null, auto_update: false },
      config: { ...bootstrap.config, available_version: null },
    };
    const api = {
      bootstrap: vi.fn().mockResolvedValue(homeBootstrap),
      getAlwaysOnTop: vi.fn().mockResolvedValue(false),
      listNotes: vi.fn().mockResolvedValue([note]),
      checkUpdate: vi.fn().mockResolvedValue(homeBootstrap.update_state),
      archiveNote,
    } as unknown as DesktopApi;
    connectApi.mockResolvedValue(api);

    await import("./main");
    await vi.waitFor(() => expect(document.querySelector(".archive-button")).not.toBeNull());

    document.querySelector<HTMLButtonElement>(".archive-button")!.click();
    await vi.waitFor(() => expect(document.querySelector(".archive-button.confirm")).not.toBeNull());
    document.querySelector<HTMLButtonElement>(".archive-button.confirm")!.click();

    await vi.waitFor(() => expect(archiveNote).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(document.querySelector(".archive-button.confirm")).toBeNull());
    expect(document.querySelector(".toast")?.textContent).toBe("Close its other window first");
  });
});
