import { useSyncExternalStore } from "react";
import type { Confirmation } from "./ConfirmDialog";

/** Unsaved edits in the Files tab, by file: kept while another file or tab is in front, until saved or discarded. */
const drafts = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** A file's unsaved text; null when it has none (saved, discarded, or back as it was). */
export function setDraft(file: string, text: string | null): void {
  if (text === null ? !drafts.delete(file) : drafts.get(file) === text) return;
  if (text !== null) drafts.set(file, text);
  version++;
  for (const listener of listeners) listener();
}

/** A file's unsaved text now, outside of drawing. */
export const draftOf = (file: string): string | null => drafts.get(file) ?? null;

/**
 * Closes a file's tab (its ×, or ⌘W while it's in front); with unsaved edits, once the user
 * agrees to lose them.
 */
export async function closeFileTab(file: string, confirm: (question: Confirmation) => Promise<boolean>, onClose: (file: string) => void): Promise<void> {
  if (draftOf(file) !== null) {
    const discard = await confirm({ title: `Close ${file.split("/").pop()}?`, description: "Its edits aren’t saved.", action: "Discard edits", danger: true });
    if (!discard) return;
    setDraft(file, null);
  }
  onClose(file);
}

/** The unsaved edits, drawn again as they change. */
export function useDrafts(): ReadonlyMap<string, string> {
  useSyncExternalStore(subscribe, () => version);
  return drafts;
}
