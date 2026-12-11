import { useSyncExternalStore } from "react";

/**
 * Just me (once "incognito"), a project's (its board's ⋯): the next task sent from its board isn't shared with the team,
 * and sending it turns Just me off again. Every other task is. Kept for each project in this window's storage, as the board's input box
 * reads it when it sends; while it's on, the board's background is tinted.
 */
const LAST = "task-visibility:";
const listeners = new Set<() => void>();

export function isIncognito(projectId: string): boolean {
  try {
    return localStorage.getItem(LAST + projectId) === "private";
  } catch {
    return false;
  }
}

export function setIncognito(projectId: string, on: boolean): void {
  try {
    localStorage.setItem(LAST + projectId, on ? "private" : "shared");
  } catch {
    // Not remembered, then: shared next time.
  }
  for (const changed of listeners) changed();
}

/** Whether the project's board is in Just me, kept up to date as it's turned on or off (sending a task turns it off). */
export function useIncognito(projectId: string | undefined): boolean {
  return useSyncExternalStore(
    (changed) => {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
    () => (projectId ? isIncognito(projectId) : false),
  );
}
