import type { Target } from "./target";

/** Where the drafts are kept, in localStorage. */
const STORAGE = "new-chat-drafts";

/**
 * What's typed on the new chat page and not sent, for each place it's for (a worktree, a project's
 * new worktree, a project with no folder, no project), by `draftKey`: kept in localStorage, so it's
 * there again when the page shows for that place, after a restart too.
 */
let drafts: Record<string, string> = (() => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE) ?? "{}");
    return saved && typeof saved === "object" ? (saved as Record<string, string>) : {};
  } catch {
    return {};
  }
})();

/** A place's key among the drafts. */
export const draftKey = (place: Target) => `${place.projectId ?? ""}\0${place.worktreePath ?? ""}`;

/** What's typed for a place: "" for nothing. */
export const draftOf = (key: string): string => drafts[key] ?? "";

/** Keeps what's typed for a place; "" (sent, or all deleted) keeps nothing. */
export function setDraft(key: string, text: string): void {
  if (draftOf(key) === text) return;
  drafts = { ...drafts };
  if (text) drafts[key] = text;
  else delete drafts[key];
  try {
    localStorage.setItem(STORAGE, JSON.stringify(drafts));
  } catch {
    // Kept until the app quits, then.
  }
}

/** What's typed for one place, taken to another (the page moved there), in place of what was typed there; with nothing typed, nothing moves. */
export function moveDraft(from: string, to: string): void {
  const text = draftOf(from);
  if (from === to || !text) return;
  setDraft(to, text);
  setDraft(from, "");
}
