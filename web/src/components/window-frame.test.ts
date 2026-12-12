import { afterEach, describe, expect, it, vi } from "vitest";

import type { DesktopApi } from "../api";
import { createWindowFrame } from "./window-frame";

function pointer(target: HTMLElement, kind: string, id: number, buttons = 0) {
  const event = new MouseEvent(kind, { bubbles: true, buttons });
  Object.defineProperty(event, "pointerId", { value: id });
  target.dispatchEvent(event);
}

function startResize(start = async () => {}) {
  const api = {
    startWindowInteraction: vi.fn(start),
    updateWindowInteraction: vi.fn(async () => {}),
    endWindowInteraction: vi.fn(async () => {}),
  };
  const frame = createWindowFrame(api as unknown as DesktopApi);
  const shell = document.createElement("div");
  document.body.append(shell);
  frame.appendResizeHandles(shell);
  const corner = shell.querySelector<HTMLElement>(".resize-bottom-right")!;
  corner.setPointerCapture = vi.fn();
  // WebView2 can lose capture as the native window is resized.
  corner.hasPointerCapture = () => false;
  pointer(corner, "pointerdown", 1, 1);
  return api;
}

afterEach(() => {
  window.dispatchEvent(new Event("blur"));
  document.body.replaceChildren();
});

describe("native window interaction", () => {
  it.each(["pointerup", "pointercancel", "pointermove"])("ends on %s outside the handle after capture is lost", async (kind) => {
    const api = startResize();
    await vi.waitFor(() => expect(api.updateWindowInteraction).toHaveBeenCalledOnce());
    pointer(document.body, kind, 2);
    expect(api.endWindowInteraction).not.toHaveBeenCalled();
    pointer(document.body, kind, 1);
    pointer(document.body, "pointerup", 1);
    expect(api.endWindowInteraction).toHaveBeenCalledOnce();
  });

  it("ends once after a pending start when the window loses focus", async () => {
    let resolve!: () => void;
    const api = startResize(() => new Promise<void>(done => { resolve = done; }));
    window.dispatchEvent(new Event("blur"));
    expect(api.endWindowInteraction).not.toHaveBeenCalled();
    resolve();
    await vi.waitFor(() => expect(api.endWindowInteraction).toHaveBeenCalledOnce());
    expect(api.updateWindowInteraction).not.toHaveBeenCalled();
  });
});
