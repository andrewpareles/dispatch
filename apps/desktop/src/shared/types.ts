export interface Worktree {
  path: string;
  /** Branch name, or the folder name for a detached HEAD. */
  label: string;
  /** null for a detached HEAD (or a worktree git no longer knows). */
  branch: string | null;
  isMain: boolean;
}

/**
 * - unmerged: the branch has commits no other branch has
 * - pr-open: a pull request for the branch is open
 * - merged: its commits are in another branch, or its pull request was merged
 * - none: the default branch, a detached HEAD, or a branch with no commits of its own
 */
export type MergeState = "none" | "unmerged" | "pr-open" | "merged";

export interface WorktreeStatus {
  /** Uncommitted lines (staged, unstaged and untracked) added and removed. */
  added: number;
  removed: number;
  merge: MergeState;
  pr?: { number: number; url: string };
}

export interface Project {
  id: string;
  name: string;
  /** The repository's main worktree. */
  path: string;
  worktrees: Worktree[];
}

export interface Message {
  id: string;
  role: "user";
  text: string;
  createdAt: number;
}

export interface Thread {
  id: string;
  projectId: string;
  worktreePath: string;
  /** Kept so the thread still shows under a sensible name if its worktree is deleted. */
  worktreeLabel: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** Set while archived: hidden from the sidebar, listed in settings. */
  archivedAt?: number;
  messages: Message[];
}

export interface AppState {
  /** In sidebar order, as are each project's worktrees. */
  projects: Project[];
  /** In sidebar order within each worktree. */
  threads: Thread[];
  /** Items marked with a purple dot: "project:<id>", "worktree:<path>" or "chat:<id>". */
  dots: string[];
}

/** What can be reordered by dragging; each kind only within its parent. */
export type SortableKind = "project" | "worktree" | "chat";

/** A repo the user has used with another coding agent, offered as a project. */
export interface Suggestion {
  /** The repo's main worktree. */
  path: string;
  label: string;
}

export interface CreateThreadInput {
  projectId: string;
  /** `null` creates a new worktree for the thread. */
  worktreePath: string | null;
  text: string;
  /** What a new worktree's branch is named after; the message if not given. */
  worktreeName?: string;
}

/** What the preload script exposes to the page as `window.api`. */
export interface Api {
  platform: string;
  getState(): Promise<AppState>;
  suggestProjects(): Promise<Suggestion[]>;
  /** Adds the repo at `path`, or asks for a folder when there's none. */
  addProject(path?: string): Promise<{ state: AppState; projectId: string | null }>;
  /** Takes the project out of the app; nothing on disk changes, and adding it again brings its chats back. */
  removeProject(projectId: string): Promise<AppState>;
  /** Asks first, then deletes the worktree's folder, its branch and its chats. `deleted` is false if not. */
  deleteWorktree(projectId: string, worktreePath: string): Promise<{ state: AppState; deleted: boolean }>;
  createThread(input: CreateThreadInput): Promise<{ state: AppState; threadId: string }>;
  sendMessage(threadId: string, text: string): Promise<AppState>;
  renameThread(threadId: string, title: string): Promise<AppState>;
  archiveThread(threadId: string, archived: boolean): Promise<AppState>;
  /** Asks for confirmation first; `deleted` is false if the user cancelled. */
  deleteThread(threadId: string): Promise<{ state: AppState; deleted: boolean }>;
  /** Git state of each of a project's worktrees, keyed by worktree path. */
  getStatus(projectId: string): Promise<Record<string, WorktreeStatus>>;
  /**
   * Saves a new order for one list: all projects (parent null), a project's worktrees
   * (parent: project id) or a worktree's chats (parent: worktree path).
   */
  reorder(kind: SortableKind, parent: string | null, ids: string[]): Promise<AppState>;
  setDot(key: string, on: boolean): Promise<AppState>;
}
