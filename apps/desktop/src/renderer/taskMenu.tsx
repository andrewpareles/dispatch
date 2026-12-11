import type { Thread, Worktree } from "../shared/types";
import type { MenuEntry } from "./RightClickMenu";

/** A task's merge of its agents' branches into its own, as its menus and its row's next step name it. */
export const MERGE = "Merge branches";

/** What a task's row's menu does, on its Kanban (the app's actions). */
export interface TaskMenuActions {
  mergeBranches: (projectId: string, task: string) => void;
  archiveWorktree: (projectId: string, worktreePath: string) => void;
  deleteWorktree: (projectId: string, worktreePath: string) => void;
  remove: (threadId: string) => void;
}

/** The name of a chat's worktree to the clipboard: its folder's, as rows showed it before they showed their chats' names. */
export const copyWorktreeName = (name: string): MenuEntry => ({
  label: "Copy worktree name",
  key: "w",
  run: () => void navigator.clipboard.writeText(name).catch(() => {}),
});

interface WorktreeMenuOf {
  projectId: string;
  worktree: Worktree;
  /** Its chats, read or not. */
  chats: Thread[];
  /** Its agents' branches with work it hasn't taken in yet. */
  unmerged: number;
  actions: TaskMenuActions;
  onRename?: () => void;
}

/**
 * A task's row's menu on the Kanban, right-clicked or from its ⋯, for a task in a worktree (`openIn`: useOpenIn's): merging
 * its agents' branches (while they have work it hasn't), opening its folder, copying its worktree's name; renaming it (its
 * chat, as the row shows it); archiving it (if it's Dispatch's own), deleting it (not the
 * repository's own checkout: that's the project's folder).
 */
export function worktreeMenu(openIn: (target: string) => MenuEntry, { projectId, worktree, unmerged, actions, onRename }: WorktreeMenuOf): MenuEntry[] {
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
    ...(onRename && away.length > 0 ? ["separator" as const] : []),
    ...away,
  ];
}

/** A chat's row's menu, with no worktree of its own to act on (one in no folder): renaming it, deleting it. */
export function chatMenu(chat: Thread, actions: TaskMenuActions, onRename: () => void): MenuEntry[] {
  return [
    { label: "Rename", key: "r", run: onRename },
    "separator",
    { label: "Delete…", key: "d", run: () => actions.remove(chat.id), danger: true },
  ];
}
