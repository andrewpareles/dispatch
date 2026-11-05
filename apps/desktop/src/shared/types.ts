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
  messages: Message[];
}

export interface AppState {
  projects: Project[];
  /** Most recently updated first. */
  threads: Thread[];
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
  addProject(): Promise<{ state: AppState; projectId: string | null }>;
  createThread(input: CreateThreadInput): Promise<{ state: AppState; threadId: string }>;
  sendMessage(threadId: string, text: string): Promise<AppState>;
}
