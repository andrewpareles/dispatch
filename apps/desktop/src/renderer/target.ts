import type { AppState } from "../shared/types";

/** Where a new chat will live. */
export interface Target {
  projectId: string;
  /** `null`: a new worktree, created when the first message is sent. */
  worktreePath: string | null;
}

/** A project's main worktree, or a new worktree if it has none. */
export function projectTarget(state: AppState, projectId: string): Target {
  const project = state.projects.find((p) => p.id === projectId);
  const main = project?.worktrees.find((w) => w.isMain) ?? project?.worktrees[0];
  return { projectId, worktreePath: main?.path ?? null };
}
