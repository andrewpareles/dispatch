export interface Worktree {
  path: string;
  /** Branch name, or the folder name for a detached HEAD. */
  label: string;
  isMain: boolean;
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

export type ThreadMenuAction = "rename" | "archive" | "delete";

export interface AppState {
  projects: Project[];
  /** Most recently updated first. */
  threads: Thread[];
}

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
}

/** What the preload script exposes to the page as `window.api`. */
export interface Api {
  platform: string;
  getState(): Promise<AppState>;
  suggestProjects(): Promise<Suggestion[]>;
  /** Adds the repo at `path`, or asks for a folder when there's none. */
  addProject(path?: string): Promise<{ state: AppState; projectId: string | null }>;
  createThread(input: CreateThreadInput): Promise<{ state: AppState; threadId: string }>;
  sendMessage(threadId: string, text: string): Promise<AppState>;
  renameThread(threadId: string, title: string): Promise<AppState>;
  archiveThread(threadId: string, archived: boolean): Promise<AppState>;
  /** Asks for confirmation first; `deleted` is false if the user cancelled. */
  deleteThread(threadId: string): Promise<{ state: AppState; deleted: boolean }>;
  /** Pops up the native chat menu; the choice arrives through `onThreadMenu`. */
  showThreadMenu(threadId: string): Promise<void>;
  /** Returns an unsubscribe function. */
  onThreadMenu(listener: (threadId: string, action: ThreadMenuAction) => void): () => void;
}
