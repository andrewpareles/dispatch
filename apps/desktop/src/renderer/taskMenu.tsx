import type { Thread, Worktree } from "../shared/types";
import { isUnread } from "./activity";
import { useOpenIn } from "./fileMenu";
import type { MenuEntry } from "./RightClickMenu";

/** A task's merge of its agents' branches into its own, as its menus and its row's next step name it. */
export const MERGE = "Merge branches";

/** What a task's row's menus do, its sidebar row's and its Kanban row's alike (the sidebar's actions). */
export interface TaskMenuActions {
  mergeBranches(projectId: string, task: string): void;
  markRead(threadId: string): void;
  markUnread(threadId: string): void;
  archiveWorktree(projectId: string, worktreePath: string): void;
  deleteWorktree(projectId: string, worktreePath: string): void;
  remove(threadId: string): void;
}

/** The name of a chat's worktree to the clipboard: its folder's, as rows showed it before they showed their chats' names. */
export const copyWorktreeName = (name: string): MenuEntry => ({
  label: "Copy worktree name",
  key: "w",
  run: () => void navigator.clipboard.writeText(name).catch(() => {}),
});

/** Marking its chats read, all of them; or, none unread, its newest unread. */
function reading(chats: Thread[], actions: TaskMenuActions): MenuEntry[] {
  const shown = chats.filter((t) => !t.archivedAt);
  const unread = shown.filter(isUnread);
  const newest = shown.reduce<Thread | undefined>((last, t) => (!last || t.updatedAt > last.updatedAt ? t : last), undefined);
  if (unread.length > 0) return [{ label: "Mark as read", key: "u", run: () => unread.forEach((t) => actions.markRead(t.id)) }];
  return newest ? [{ label: "Mark as unread", key: "u", run: () => actions.markUnread(newest.id) }] : [];
}

/**
 * A worktree's row's menu, right-clicked or from its ⋯, in the sidebar and on the Kanban alike: merging its agents'
 * branches (while they have work it hasn't), opening its folder, copying its worktree's name; renaming it (its chat, as
 * the row shows it), marking it read or unread; archiving it (if it's Dispatch's own), deleting it (not the repository's
 * own checkout: that's the project's folder).
 */
export function useWorktreeMenu(of: WorktreeMenuOf): MenuEntry[] {
  return worktreeMenu(useOpenIn(), of);
}

interface WorktreeMenuOf {
  projectId: string;
  worktree: Worktree;
  /** Its chats, read or not. */
  chats: Thread[];
  /** Its agents' branches with work it hasn't taken in yet. */
  unmerged: number;
  actions: TaskMenuActions;
  onRename?(): void;
}

/** The same, for a row that has its folder's Open in already (useOpenIn), or that may have no worktree. */
export function worktreeMenu(openIn: (target: string) => MenuEntry, { projectId, worktree, chats, unmerged, actions, onRename }: WorktreeMenuOf): MenuEntry[] {
  const read = reading(chats, actions);
  const away: MenuEntry[] = [
    ...(worktree.own ? [{ label: "Archive", key: "a", run: () => actions.archiveWorktree(projectId, worktree.path) }] : []),
    ...(worktree.isMain ? [] : [{ label: "Delete…", key: "d", run: () => actions.deleteWorktree(projectId, worktree.path), danger: true }]),
  ];
  return [
    ...(unmerged > 0 ? [{ label: MERGE, key: "m", run: () => actions.mergeBranches(projectId, worktree.path) }] : []),
    openIn(worktree.path),
    copyWorktreeName(worktree.label),
    "separator",
    ...(onRename ? [{ label: "Rename", key: "r", run: onRename }] : []),
    ...read,
    ...((onRename || read.length > 0) && away.length > 0 ? ["separator" as const] : []),
    ...away,
  ];
}

/** A chat's row's menu, with no worktree of its own to act on (one in no folder): renaming it, marking it, deleting it. */
export function chatMenu(chat: Thread, actions: TaskMenuActions, onRename: () => void): MenuEntry[] {
  return [
    { label: "Rename", key: "r", run: onRename },
    ...reading([chat], actions),
    "separator",
    { label: "Delete…", key: "d", run: () => actions.remove(chat.id), danger: true },
  ];
}
