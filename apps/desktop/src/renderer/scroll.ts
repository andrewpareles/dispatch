/**
 * Scrolls without macOS's scrollbar showing, as it does for a script's scroll (and a chat keeping
 * at its bottom is one): it doesn't while the box can't scroll, so for that moment it can't. A
 * scrollbar that takes room shows anyway, and taking it away would lay the chat out again.
 */
export function scrollQuietly(scroll: HTMLElement, top: number) {
  top = Math.max(0, top);
  if (scroll.scrollTop === top) return;
  const overlay = scroll.offsetWidth === scroll.clientWidth;
  if (overlay) scroll.style.overflowY = "hidden";
  scroll.scrollTop = top;
  if (overlay) scroll.style.overflowY = "";
}
