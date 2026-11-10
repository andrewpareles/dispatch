import type { Project } from "../shared/types";

/** Where a new chat will live. */
export interface Target {
  /** null: not in a project; the chat has no folder. */
  projectId: string | null;
  /** In a project with a folder, `null` is a new worktree, made when the first message is sent; otherwise always `null`. */
  worktreePath: string | null;
}

/** A new chat in the project: in a new worktree when it has a folder. */
export const projectTarget = (projectId: string): Target => ({ projectId, worktreePath: null });

/** A new chat in no project, with no folder. */
export const noProject: Target = { projectId: null, worktreePath: null };

/**
 * Whether a new chat's target is a place with chats of its own, shown as tabs: a worktree, a
 * project without a folder, or no project. Not a new worktree.
 */
export const isPlace = (target: Target, projects: Project[]) =>
  target.worktreePath !== null || !projects.find((p) => p.id === target.projectId)?.path;

/** The last part of a folder's path. */
export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
