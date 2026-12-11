/**
 * Scrolls without macOS's overlay scrollbar showing, as it does for a script's scroll: it doesn't while the box can't scroll.
 * A scrollbar that takes room shows anyway: taking it away would lay the chat out again.
 */
export function scrollQuietly(scroll: HTMLElement, top: number) {
  top = Math.max(0, top);
  if (scroll.scrollTop === top) return;
  const overlay = scroll.offsetWidth === scroll.clientWidth;
  if (overlay) scroll.style.overflowY = "hidden";
  scroll.scrollTop = top;
  if (overlay) scroll.style.overflowY = "";
}
