import { showError } from "./toast";
import { type DesktopApi, type WindowInteractionRegion, type WindowResizeEdge } from "../api";

export function createWindowFrame(api: DesktopApi) {
  let overlayScrollbarCleanup: (() => void) | null = null;
  function beginWindowInteraction(
    event: PointerEvent,
    region: WindowInteractionRegion,
  ): void {
    const target = event.currentTarget as HTMLElement;
    event.preventDefault();
    target.setPointerCapture(event.pointerId);

    const listeners = new AbortController();
    const { signal } = listeners;
    let started = false;
    let updatePending = false;
    const end = () => {
      if (signal.aborted) return;
      listeners.abort();
      if (target.hasPointerCapture(event.pointerId)) {
        target.releasePointerCapture(event.pointerId);
      }
      if (started) void api.endWindowInteraction();
    };
    const release = (up: PointerEvent) => {
      if (up.pointerId === event.pointerId) end();
    };
    const update = (move: PointerEvent) => {
      if (move.pointerId !== event.pointerId) return;
      if (!(move.buttons & 1)) return end();
      if (!started || updatePending) return;
      updatePending = true;
      window.requestAnimationFrame(() => {
        if (signal.aborted) return;
        void api.updateWindowInteraction().finally(() => {
          updatePending = false;
        });
      });
    };

    // A native resize can drop WebView2 capture and deliver pointerup to the editor.
    window.addEventListener("pointermove", update, { capture: true, signal });
    window.addEventListener("pointerup", release, { capture: true, signal });
    window.addEventListener("pointercancel", release, { capture: true, signal });
    window.addEventListener("blur", end, { signal });
    void api.startWindowInteraction(region)
      .then(() => {
        started = true;
        return signal.aborted ? api.endWindowInteraction() : api.updateWindowInteraction();
      })
      .catch((error) => {
        end();
        showError(error);
      });
  }

  const resizeEdges: WindowResizeEdge[] = [
    "top",
    "right",
    "bottom",
    "left",
    "top_left",
    "top_right",
    "bottom_right",
    "bottom_left",
  ];

  function appendResizeHandles(shell: HTMLElement): void {
    for (const edge of resizeEdges) {
      const handle = document.createElement("div");
      handle.className = `resize-handle resize-${edge.replace("_", "-")}`;
      handle.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        beginWindowInteraction(event, edge);
      });
      shell.append(handle);
    }
  }

  function attachOverlayScrollbar(scroller: HTMLElement): void {
    const parent = scroller.parentElement;
    if (!parent) return;
    parent.classList.add("scrollbar-hover-area");
    scroller.classList.add("overlay-scroll-surface");
    const rail = document.createElement("div");
    rail.className = "overlay-scrollbar";
    rail.innerHTML = '<div class="overlay-scrollbar-thumb"></div>';
    const thumb = rail.firstElementChild as HTMLElement;
    parent.append(rail);

    let animationFrame = 0;
    const sync = () => {
      animationFrame = 0;
      const viewportHeight = scroller.clientHeight;
      const maximumScroll = scroller.scrollHeight - viewportHeight;
      rail.style.top = `${scroller.offsetTop}px`;
      rail.style.height = `${viewportHeight}px`;
      rail.classList.toggle("is-scrollable", maximumScroll > 1);
      if (maximumScroll <= 1) return;
      const thumbHeight = Math.max(34, viewportHeight * viewportHeight / scroller.scrollHeight);
      const travel = viewportHeight - thumbHeight;
      thumb.style.height = `${thumbHeight}px`;
      thumb.style.transform = `translateY(${travel * scroller.scrollTop / maximumScroll}px)`;
    };
    const scheduleSync = () => {
      if (!animationFrame) animationFrame = window.requestAnimationFrame(sync);
    };
    const resizeObserver = new ResizeObserver(scheduleSync);
    const mutationObserver = new MutationObserver(scheduleSync);
    resizeObserver.observe(scroller);
    mutationObserver.observe(scroller, { childList: true, characterData: true, subtree: true });
    scroller.addEventListener("scroll", scheduleSync, { passive: true });

    thumb.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      thumb.setPointerCapture(event.pointerId);
      const startY = event.clientY;
      const startScroll = scroller.scrollTop;
      const move = (moveEvent: PointerEvent) => {
        const travel = rail.clientHeight - thumb.offsetHeight;
        const maximumScroll = scroller.scrollHeight - scroller.clientHeight;
        if (travel > 0) {
          scroller.scrollTop = startScroll + (moveEvent.clientY - startY) * maximumScroll / travel;
        }
      };
      const end = () => {
        thumb.removeEventListener("pointermove", move);
        thumb.removeEventListener("pointerup", end);
        thumb.removeEventListener("pointercancel", end);
        if (thumb.hasPointerCapture(event.pointerId)) thumb.releasePointerCapture(event.pointerId);
      };
      thumb.addEventListener("pointermove", move);
      thumb.addEventListener("pointerup", end);
      thumb.addEventListener("pointercancel", end);
    });

    sync();
    overlayScrollbarCleanup = () => {
      if (animationFrame) window.cancelAnimationFrame(animationFrame);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      scroller.removeEventListener("scroll", scheduleSync);
      rail.remove();
      parent.classList.remove("scrollbar-hover-area");
      scroller.classList.remove("overlay-scroll-surface");
    };
  }

  function detachScrollbar() {
    overlayScrollbarCleanup?.();
    overlayScrollbarCleanup = null;
  }

  return { beginWindowInteraction, appendResizeHandles, attachOverlayScrollbar, detachScrollbar };
}
