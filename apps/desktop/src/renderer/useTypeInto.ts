import { useCallback, useRef, type RefObject } from "react";
import { useKeys } from "./ui";

/** Where keys are taken already: a field, and what's open over the window (a dialog, a menu, a list to pick from). */
const FIELDS = "input, textarea, select, [contenteditable]";
const OPEN = ".modal, [role=menu], [role=listbox]";

/** A key that types a character, pressed where nothing takes it. Not a space: that presses what's focused. */
function types(e: KeyboardEvent): boolean {
  if (e.key.length !== 1 || e.key === " " || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.defaultPrevented) return false;
  return !(e.target instanceof Element && e.target.closest(FIELDS)) && !document.querySelector(OPEN);
}

/**
 * A box (its ref, for its textarea) that typing where nothing else takes it goes to, unless what `unless` selects is open
 * (another box's in view): it takes the focus, its caret at the end, before the key lands, so the key lands in it.
 */
export function useTypeInto(unless: string | null): RefObject<HTMLTextAreaElement | null> {
  const box = useRef<HTMLTextAreaElement>(null);
  useKeys(
    useCallback(
      (e: KeyboardEvent) => {
        const el = box.current;
        if (!el || !types(e) || (unless !== null && document.querySelector(unless))) return;
        el.setSelectionRange(el.value.length, el.value.length);
        el.focus();
      },
      [unless],
    ),
  );
  return box;
}
