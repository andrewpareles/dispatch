import { useSyncExternalStore } from "react";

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

/** The unsaved edits, drawn again as they change. */
export function useDrafts(): ReadonlyMap<string, string> {
  useSyncExternalStore(subscribe, () => version);
  return drafts;
}
