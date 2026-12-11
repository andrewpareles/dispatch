import type { Project } from "../shared/types";

/** Where a new chat will live: projectId null, in no project; worktreePath null, a new worktree in a project with a folder, else no folder. */
export interface Target {
  projectId: string | null;
  worktreePath: string | null;
}

export const projectTarget = (projectId: string): Target => ({ projectId, worktreePath: null });

export const noProject: Target = { projectId: null, worktreePath: null };

/** A place with chats of its own: a worktree, a project without a folder, or no project. Not a new worktree. */
export const isPlace = (target: Target, projects: Project[]) => target.worktreePath !== null || !projects.find((p) => p.id === target.projectId)?.path;

export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
