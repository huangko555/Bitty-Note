export function openContextMenu(menu: HTMLElement, x: number, y: number, onClose: () => void) {
  const origin = document.activeElement;
  document.body.append(menu);

  const viewportPadding = 6;
  const bounds = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(viewportPadding, Math.min(x, window.innerWidth - bounds.width - viewportPadding))}px`;
  menu.style.top = `${Math.max(viewportPadding, Math.min(y, window.innerHeight - bounds.height - viewportPadding))}px`;

  const close = () => {
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("blur", close);
    window.removeEventListener("resize", close);
    menu.remove();
    onClose();
  };
  const onPointerDown = (event: PointerEvent) => {
    if (!(event.target instanceof Node) || !menu.contains(event.target)) close();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      close();
      if (origin instanceof HTMLElement) origin.focus({ preventScroll: true });
      return;
    }
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const items = [...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    if (!items.length) return;
    event.preventDefault();
    const active = items.findIndex((item) => item === document.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : (active + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };
  const onScroll = (event: Event) => {
    if (event.target !== menu) close();
  };

  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("scroll", onScroll, true);
  window.addEventListener("blur", close);
  window.addEventListener("resize", close);
  menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  return close;
}
