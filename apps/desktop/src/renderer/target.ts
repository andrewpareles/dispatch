
/** Where a new chat will live. */
export interface Target {
  projectId: string;
  /** `null`: a new worktree, created when the first message is sent. */
  worktreePath: string | null;
}

/** A new chat in the project, in a new worktree. */
export const projectTarget = (projectId: string): Target => ({ projectId, worktreePath: null });
