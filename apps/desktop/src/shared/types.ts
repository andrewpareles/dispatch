import type { UIMessageChunk } from "ai";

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
  role: "user" | "assistant";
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

export type Provider = "anthropic" | "openai";

export interface ModelOption {
  /** The provider's model ID, e.g. "claude-fable-5-1". */
  id: string;
  provider: Provider;
  label: string;
}

/** What the page may know about the AI settings: never the keys themselves. */
export interface AiSettings {
  /** The last 4 characters of each saved key; providers without a key are missing. */
  keys: Partial<Record<Provider, string>>;
  /** Models of the providers that have a key, most capable first. */
  models: ModelOption[];
  /** The model replies come from, or null when there's no key. */
  model: string | null;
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
  getAiSettings(): Promise<AiSettings>;
  /** The key is encrypted and kept in the main process. */
  saveApiKey(provider: Provider, key: string): Promise<AiSettings>;
  clearApiKey(provider: Provider): Promise<AiSettings>;
  setModel(modelId: string): Promise<AiSettings>;
  /** Starts a reply to the thread as saved; it streams through `onReplyChunk`. */
  reply(threadId: string): Promise<void>;
  stopReply(threadId: string): Promise<void>;
  /** `chunk` is null once the reply has ended and been saved. Returns an unsubscribe function. */
  onReplyChunk(listener: (threadId: string, chunk: UIMessageChunk | null) => void): () => void;
}
