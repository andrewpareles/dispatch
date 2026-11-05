import type { UIMessage, UIMessageChunk } from "ai";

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
  role: "user" | "assistant";
  /** The reply's text, without its tool calls. */
  text: string;
  /** A reply's text and tool calls, in order, as the AI SDK has them; just `text` when missing. */
  parts?: UIMessage["parts"];
  createdAt: number;
}

/** A tool call waiting for the user to allow it. */
export interface Approval {
  /** The tool call's ID. */
  id: string;
  threadId: string;
  tool: string;
  /** What it will do, e.g. the command. */
  summary: string;
}

/** The browser panel's page, for its toolbar. */
export interface BrowserState {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export type PanelKind = "terminal" | "browser";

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
  /** When the user last had it open; a reply that came after is unread. */
  readAt?: number;
  /** The model its replies come from: the default when unset, or when that model's key is gone. */
  model?: string;
  messages: Message[];
}

export interface AppState {
  /** In sidebar order, as are each project's worktrees. */
  projects: Project[];
  /** In sidebar order within each worktree. */
  threads: Thread[];
  /** Items marked with a purple dot: "project:<id>", "worktree:<path>" or "chat:<id>". */
  dots: string[];
  /** Chats with a reply in progress. */
  replying: string[];
  /** Tool calls waiting for the user to allow them. */
  approvals: Approval[];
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
  /** The model for its replies; the default if not given. */
  model?: string;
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
  /** Models of the providers that have a key; the first is the default. */
  models: ModelOption[];
  /** The model replies come from, or null when there's no key. */
  model: string | null;
  /** Commands and file changes run without asking first. */
  autoApprove: boolean;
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
  /** Marks the chat as seen now, so its replies so far aren't unread. */
  markRead(threadId: string): Promise<AppState>;
  /** The model the chat's replies come from from now on. */
  setThreadModel(threadId: string, model: string): Promise<AppState>;
  /** Called when the state changed without the page asking, e.g. a reply started or ended. Returns an unsubscribe function. */
  onStateChanged(listener: () => void): () => void;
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
  setAutoApprove(on: boolean): Promise<AiSettings>;
  /** Allows or denies a tool call that's waiting (see `AppState.approvals`). */
  answerApproval(id: string, allowed: boolean): Promise<void>;

  /** Starts the worktree's shell if needed; resolves to what it shows so far, up to output chunk `seq`. */
  terminalOpen(cwd: string): Promise<{ screen: string; seq: number }>;
  terminalInput(cwd: string, data: string): void;
  terminalResize(cwd: string, cols: number, rows: number): void;
  /** Types a command into the worktree's terminal and presses Return. */
  terminalRun(cwd: string, command: string): Promise<void>;
  /** Output from any worktree's shell, numbered per shell. Returns an unsubscribe function. */
  onTerminalData(listener: (cwd: string, data: string, seq: number) => void): () => void;
  onTerminalExit(listener: (cwd: string) => void): () => void;

  /** Where the browser panel shows the page, in window coordinates; null hides it. */
  browserBounds(rect: { x: number; y: number; width: number; height: number } | null): void;
  browserState(): Promise<BrowserState>;
  browserNavigate(url: string): Promise<void>;
  browserBack(): void;
  browserForward(): void;
  browserReload(): void;
  onBrowserState(listener: (state: BrowserState) => void): () => void;
  /** The agent is using a panel, so it should be open. Returns an unsubscribe function. */
  onShowPanel(listener: (panel: PanelKind) => void): () => void;
}
